/**
 * Design §19.13 P2-E2/E3 — bridge EnvoyHome turn deps ↔ envoy-harness Agent/LocalMeshSubmitter.
 * Children (E2) and parent (E3) share HomeModelAdapter + jail ToolRegistry.
 */

import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  Agent,
  DEFAULT_RETRY_POLICY,
  HookRegistry,
  InMemorySession,
  LocalMeshSubmitter,
  ToolRegistry,
  newSessionId,
  type ContentBlock,
  type CompleteInput,
  type Message,
  type ModelAdapter,
  type ModelResponse,
  type SubagentInput,
  type SubagentResult,
  type Tool,
} from "@envoymesh/envoy-harness";
import {
  homeToolContract,
  parseAssistantToolCalls,
  ToolRefusal,
  type ProviderHandle,
} from "@envoyhome/harness-host";
import type {
  ChatMessage,
  CompletionRequest,
  CompletionResult,
  CompletionToolCall,
  CompletionToolDef,
} from "@envoyhome/providers";
import {
  harnessMessagesToAnthropic,
  harnessMessagesToOpenAI,
  harnessToolsToOpenAI,
  mergeAnthropicSystem,
} from "./harness-openai-wire.js";
import { harnessBrowserToolZod, isHarnessBrowserToolName } from "./home-harness-browser-tools.js";

/**
 * Harness-registered tools Home deliberately keeps after `new Agent(...)`.
 *
 * Home's surface is an explicit allow-list (`parentToolNamesForSurface` for the
 * parent, `allowTools` for a child), so the constructor's own additions are
 * treated as suspects, not as surface. `Agent` registers into *any*
 * `ToolRegistry` it is handed (and, with a `meshSubmitter`, adds a whole
 * orchestrator set), so the default must be "strip unless listed here":
 *
 *  - `task` — the harness-native child spawner the turn relies on
 *    (Design §19.13 P2-E2/E3; `parentToolNamesForSurface` omits it for exactly
 *    this reason).
 *  - `suggest_follow_ups` — predates the pin; feeds TurnHints.
 *
 * Everything else the constructor adds is dropped, notably:
 *  - `wait_inbox` — blocks up to 10 min for an inbox producer Home never wires;
 *  - `todo_write` — ACP `plan_update` state no Home client renders;
 *  - `workflow` — a second orchestration engine (Design §19.3 / AGENTS.md:
 *    Home's workflows are `@envoyhome/workflows`, never a harness engine);
 *  - `spawn_agent` / `followup_task` / `send_input` / `wait_agent` /
 *    `close_agent` — new aliases over the same submitter, duplicating `task`;
 *  - `interrupt_agent` / `list_agents` / `send_message` — the pre-`4d2905f`
 *    child-control trio. Home's children are synchronous (`task` awaits; there
 *    is no background path) and nothing in Home dispatches these, so they only
 *    advertised steering that could never work.
 */
const HARNESS_ALLOWED_AUTO_TOOLS = new Set(["suggest_follow_ups", "task"]);

/**
 * Remove every tool the harness added on top of `keep` (the caller's own tool
 * names, snapshotted *before* constructing the `Agent`).
 */
export function stripHarnessAutoTools(registry: ToolRegistry, keep: Iterable<string>): void {
  const allowed = new Set(HARNESS_ALLOWED_AUTO_TOOLS);
  for (const name of keep) allowed.add(name);
  for (const tool of registry.list()) {
    if (!allowed.has(tool.name)) registry.unregister(tool.name);
  }
}

const HOME_CHILD_COST_USD = 1;
const HOME_CHILD_DEADLINE_MS = 120_000;

/** Effective parent-Agent harness cap for web_search (0 = disabled). For probe/doctor. */
export function webSearchHarnessTimeoutMs(): number {
  return homeToolTimeoutMs("web_search") ?? 0;
}

/** Harness executor budget — must exceed SERP + extract legs (Design §9.5f). */
function homeToolTimeoutMs(toolName: string): number | undefined {
  switch (toolName) {
    case "web_search": {
      // SERP budgets live inside WebSearchService (DDG ~20s, browser leg up to ~180s).
      // Default harness cap **off**: envoy-harness runWithToolTimeout can false-fire at ~2s
      // (grace abandon) while reporting a 420s budget — users see instant "search failed".
      // ENVOYHOME_WEB_SEARCH_TOOL_TIMEOUT_MS overrides (e.g. 420000 to re-enable cap).
      const raw = (process.env.ENVOYHOME_WEB_SEARCH_TOOL_TIMEOUT_MS ?? "").trim();
      if (raw === "0" || raw === "") return 0;
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0) return Math.floor(n);
      return 0;
    }
    case "web_research":
      return 300_000;
    case "web_extract":
      return 120_000;
    case "oasis_native":
    case "oasis_browser":
      return 600_000;
    default:
      if (toolName.startsWith("browser_") || toolName.startsWith("oasis_")) {
        return 300_000;
      }
      return undefined;
  }
}
const HOME_CHILD_MAX_ITERATIONS = 4;
/**
 * Parent Agent.run bound (Design §19.13 P2-E3).
 * Harness default is 50; home chat often needs multi-step tool rounds
 * (list → get_state → actuate / schedule / memory). 12 was too tight and
 * surfaced as "agent loop exceeded max iterations (12)" on ordinary turns.
 * Default 48 (raised from 32 for long complex tasks). Override with
 * ENVOYHOME_PARENT_MAX_ITERATIONS (clamped 8…80). Schedule/unattended
 * agentTurn uses maxToolRounds (≤5) instead — never this default.
 */
function resolveParentMaxIterations(): number {
  const raw = (process.env.ENVOYHOME_PARENT_MAX_ITERATIONS ?? "").trim();
  if (raw) {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 8 && n <= 80) return Math.floor(n);
  }
  return 48;
}
const HOME_PARENT_MAX_ITERATIONS = resolveParentMaxIterations();

/**
 * Parse `ENVOYHOME_PARENT_CONTINUATION_PHASES` (or any raw string).
 * Valid integers in 0…3 win; empty / invalid → default **2**.
 * Exported for unit tests (module-load constant cannot be re-resolved).
 */
export function parseParentContinuationPhasesEnv(
  raw: string | undefined,
): number {
  const t = (raw ?? "").trim();
  if (t) {
    const n = Number(t);
    if (Number.isFinite(n) && n >= 0 && n <= 3) return Math.floor(n);
  }
  return 2;
}

/**
 * Attended silent in-run continuation phases (Design §19.13 / 2026-11-23).
 * Default 2; override with ENVOYHOME_PARENT_CONTINUATION_PHASES (clamped 0…3).
 * Schedule/unattended MUST pass 0 via TurnService — never this default alone.
 */
const HOME_PARENT_CONTINUATION_PHASES = parseParentContinuationPhasesEnv(
  process.env.ENVOYHOME_PARENT_CONTINUATION_PHASES,
);

/** Fail-closed default for schedule / unattended agentTurn when maxToolRounds omitted. */
const HOME_SCHEDULE_MAX_TOOL_ROUNDS = 5;

/** Clamp schedule agentTurn maxToolRounds to 1…HOME_SCHEDULE_MAX_TOOL_ROUNDS. */
export function clampScheduleMaxToolRounds(n: number | undefined): number {
  if (typeof n === "number" && Number.isFinite(n)) {
    return Math.max(1, Math.min(HOME_SCHEDULE_MAX_TOOL_ROUNDS, Math.floor(n)));
  }
  return HOME_SCHEDULE_MAX_TOOL_ROUNDS;
}

/** Clamp interactive parent maxIterations to 1…80 (env override band). */
export function clampParentMaxIterations(n: number): number {
  if (!Number.isFinite(n)) return HOME_PARENT_MAX_ITERATIONS;
  return Math.min(80, Math.max(1, Math.floor(n)));
}

/** Clamp attended parent maxContinuationPhases to 0…3. */
export function clampParentContinuationPhases(n: number): number {
  if (!Number.isFinite(n)) return HOME_PARENT_CONTINUATION_PHASES;
  return Math.min(3, Math.max(0, Math.floor(n)));
}

/**
 * Same contract `dispatchTool` checks. Direct workflow calls skip this
 * registry, so the schemas live in harness-host and both paths use them.
 */
function registeredHomeTool(name: string): {
  parameters: z.ZodTypeAny;
  output: z.ZodTypeAny;
} {
  const harnessParams = isHarnessBrowserToolName(name)
    ? harnessBrowserToolZod(name)
    : undefined;
  if (harnessParams) {
    return { parameters: harnessParams, output: z.string() };
  }
  return (
    homeToolContract(name) ?? {
      parameters: z.record(z.string(), z.unknown()),
      output: z.string(),
    }
  );
}

function messageToText(msg: Message): string {
  const parts: string[] = [];
  for (const b of msg.content) {
    if (b.type === "text") parts.push(b.text);
    else if (b.type === "tool_call") {
      parts.push(`[tool_call ${b.name} ${JSON.stringify(b.args)}]`);
    } else if (b.type === "tool_result") {
      parts.push(
        `[tool_result ${b.toolCallId}${b.isError ? " ERROR" : ""}: ${typeof b.content === "string" ? b.content : JSON.stringify(b.content)}]`,
      );
    }
  }
  return parts.join("\n").trim();
}

function toChatMessages(messages: ReadonlyArray<Message>): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of messages) {
    const text = messageToText(m);
    if (!text) continue;
    if (m.role === "system") {
      out.push({ role: "system", content: text });
    } else if (m.role === "assistant") {
      out.push({ role: "assistant", content: text });
    } else {
      // user + tool results → user channel for text-only providers
      out.push({ role: "user", content: text });
    }
  }
  return out;
}

/**
 * Map Home fence `task` args → harness TaskInput (capability_tag / cost / deadline).
 * Always force Home child caps — never pass through model-supplied ceilings or
 * tip-only fields (`run_in_background`, sponsor/peer, …).
 */
export function homeTaskArgsToHarness(args: Record<string, unknown>): Record<string, unknown> {
  const cap = "home-helper";
  const cost = HOME_CHILD_COST_USD;
  const deadline = HOME_CHILD_DEADLINE_MS;

  if (Array.isArray(args.tasks) && args.tasks.length > 0) {
    const tasks = args.tasks
      .map((raw) => {
        if (!raw || typeof raw !== "object") return null;
        const row = raw as Record<string, unknown>;
        const objective =
          (typeof row.objective === "string" && row.objective.trim()) ||
          (typeof row.prompt === "string" && row.prompt.trim()) ||
          "";
        if (!objective) return null;
        return {
          objective: objective.slice(0, 8000),
          capability_tag: cap,
          cost_ceiling_usd: cost,
          deadline_ms: deadline,
        };
      })
      .filter((t): t is NonNullable<typeof t> => t !== null);
    if (tasks.length > 0) {
      return {
        capability_tag: cap,
        cost_ceiling_usd: cost,
        deadline_ms: deadline,
        tasks,
      };
    }
  }

  const objective =
    (typeof args.objective === "string" && args.objective.trim()) ||
    (typeof args.prompt === "string" && args.prompt.trim()) ||
    "";
  // Always force Home caps — never return raw model args (even if objective empty).
  return {
    ...(objective ? { objective: objective.slice(0, 8000) } : {}),
    capability_tag: cap,
    cost_ceiling_usd: cost,
    deadline_ms: deadline,
  };
}

export interface HomeModelAdapterOptions {
  allowSandbox?: boolean;
  /** Legacy — prefer read/actuation split (Design `2026-12-15d`). */
  allowSmartHome?: boolean;
  allowSmartHomeRead?: boolean;
  allowSmartHomeActuation?: boolean;
  schedulesOnly?: boolean;
  /** Parent attended turns — fence MAY propose exec (ApprovalSink still asks). */
  allowExec?: boolean;
  allowHttpFetch?: boolean;
  /** Design §9.5k / V-OFFICE-42 — fence may parse sql_* when DuckDB ready. */
  allowLocalSql?: boolean;
  /** Rewrite Home-style task fences into harness TaskInput. */
  normalizeTaskArgs?: boolean;
  /**
   * When true (default), send OpenAI `tools` on local/compat providers so locals
   * can use native `tool_calls` like cloud models, with envoyhome-tools fence fallback.
   */
  nativeToolCalling?: boolean;
  /**
   * Per-completion gate (e.g. from MixRouter `supportsTools` on the active provider).
   * When it returns false, only envoyhome-tools fence is used for that round.
   */
  shouldUseNativeTools?: () => boolean;
  /** OpenAI chat/completions vs Anthropic Messages tool wire. */
  toolWire?: () => "openai" | "anthropic";
  /** Fired when tools are taken from native API vs envoyhome-tools fence. */
  onToolInvokeStyle?: (style: "native" | "fence") => void;
}

/** Provider-backed or test stub completion (Design §8.1 tool parity). */
export type HomeModelComplete = (req: CompletionRequest) => Promise<CompletionResult>;

/** Wrap legacy text-only stubs used in unit tests. */
export function homeModelTextComplete(
  fn: (messages: ChatMessage[]) => Promise<string> | string,
): HomeModelComplete {
  return async (req) => ({
    text: await fn(req.messages),
    model: "stub",
  });
}

/**
 * ProviderHandle → ModelAdapter. Parses envoyhome-tools fences into Agent tool_use.
 */
export class HomeModelAdapter implements ModelAdapter {
  constructor(
    private readonly completeFn: HomeModelComplete,
    private readonly opts: HomeModelAdapterOptions = {},
  ) {}

  static fromProviderHandle(
    handle: ProviderHandle,
    opts?: HomeModelAdapterOptions,
  ): HomeModelAdapter {
    return new HomeModelAdapter(async (req) => {
      const out = await handle.complete({
        ...req,
        maxTokens: req.maxTokens ?? 2048,
      });
      return {
        text: out.text ?? "",
        model: out.model,
        ...(out.toolCalls !== undefined ? { toolCalls: out.toolCalls } : {}),
        ...(out.usage !== undefined ? { usage: out.usage } : {}),
      };
    }, opts);
  }

  private parseFenceOptions() {
    return {
      allowSandbox: this.opts.allowSandbox !== false,
      allowSmartHome: this.opts.allowSmartHome === true,
      ...(this.opts.allowSmartHomeRead !== undefined
        ? { allowSmartHomeRead: this.opts.allowSmartHomeRead }
        : {}),
      ...(this.opts.allowSmartHomeActuation !== undefined
        ? { allowSmartHomeActuation: this.opts.allowSmartHomeActuation }
        : {}),
      schedulesOnly: this.opts.schedulesOnly === true,
      allowExec: this.opts.allowExec === true,
      allowHttpFetch: this.opts.allowHttpFetch === true,
      ...(this.opts.allowLocalSql ? { allowLocalSql: true } : {}),
    };
  }

  private toolCallsToContent(
    allowed: Set<string>,
    native: CompletionToolCall[],
    replyText: string,
  ): ContentBlock[] | null {
    const calls = native.filter((c) => allowed.has(c.name));
    if (calls.length === 0) return null;
    const content: ContentBlock[] = [];
    if (replyText.trim()) content.push({ type: "text", text: replyText.trim() });
    for (const c of calls.slice(0, 6)) {
      let args: unknown = c.args;
      if (
        this.opts.normalizeTaskArgs &&
        c.name === "task" &&
        args &&
        typeof args === "object" &&
        !Array.isArray(args)
      ) {
        args = homeTaskArgsToHarness(args as Record<string, unknown>);
      }
      content.push({
        type: "tool_call",
        id: c.id?.trim() || `home-${randomUUID().slice(0, 8)}`,
        name: c.name,
        args,
      });
    }
    return content;
  }

  async complete(input: CompleteInput): Promise<ModelResponse> {
    const allowed = new Set(input.tools.map((t) => t.name));
    const profileOk = this.opts.shouldUseNativeTools?.() ?? true;
    const useNative =
      this.opts.nativeToolCalling !== false &&
      profileOk &&
      input.tools.length > 0;
    const wire = this.opts.toolWire?.() ?? "openai";
    const tools = useNative ? harnessToolsToOpenAI(input.tools) : undefined;
    let openaiMessages = harnessMessagesToOpenAI(input.messages);
    let anthropicWire = harnessMessagesToAnthropic(input.messages);

    const standingChat = toChatMessages(input.messages);
    const result = await this.completeFn({
      messages: standingChat,
      ...(useNative && wire === "openai" && openaiMessages.length > 0
        ? { openaiMessages }
        : {}),
      ...(useNative && wire === "anthropic"
        ? { anthropicWire }
        : {}),
      ...(tools !== undefined && tools.length > 0 ? { tools } : {}),
      ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
    });

    const raw = result.text ?? "";
    if (result.toolCalls?.length) {
      const nativeContent = this.toolCallsToContent(allowed, result.toolCalls, raw);
      if (nativeContent) {
        this.opts.onToolInvokeStyle?.("native");
        return { content: nativeContent, stopReason: "tool_use" };
      }
    }

    const { tools: fenced, replyText } = parseAssistantToolCalls(raw, this.parseFenceOptions());
    const fenceCalls = fenced.filter((t) => allowed.has(t.tool));
    if (fenceCalls.length > 0) {
      this.opts.onToolInvokeStyle?.("fence");
      const content: ContentBlock[] = [];
      if (replyText.trim()) content.push({ type: "text", text: replyText.trim() });
      for (const c of fenceCalls.slice(0, 6)) {
        let args = c.args;
        if (
          this.opts.normalizeTaskArgs &&
          c.tool === "task" &&
          args &&
          typeof args === "object" &&
          !Array.isArray(args)
        ) {
          args = homeTaskArgsToHarness(args as Record<string, unknown>);
        }
        content.push({
          type: "tool_call",
          id: `home-${randomUUID().slice(0, 8)}`,
          name: c.tool,
          args,
        });
      }
      return { content, stopReason: "tool_use" };
    }
    return {
      content: [{ type: "text", text: raw || replyText || "(empty)" }],
      stopReason: "end_turn",
    };
  }
}

function refusedToolResult(err: unknown): {
  content: string;
  isError: true;
  meta?: { failure: { code: "invalid_arguments" | "invalid_output" | "execution"; ran: boolean } };
} {
  const message = err instanceof Error ? err.message : String(err);
  if (err instanceof ToolRefusal && err.code) {
    return {
      content: message,
      isError: true,
      meta: { failure: { code: err.code, ran: err.ran } },
    };
  }
  return { content: message, isError: true };
}

export type HomeChildDispatch = (
  tool: string,
  args: Record<string, unknown>,
) => Promise<string>;

/** Register Home jail tools only (never harness BUILTIN_TOOLS / process.cwd). */
export function buildHomeChildToolRegistry(
  allowTools: string[],
  dispatch: HomeChildDispatch,
  catalog?: CompletionToolDef[],
): ToolRegistry {
  const registry = new ToolRegistry();
  const defByName = new Map((catalog ?? []).map((d) => [d.name, d]));
  // Caller MUST pass an already-filtered allow-list (no task/spawn/exec/ha_/mqtt_/browser).
  for (const name of allowTools) {
    if (!name.trim()) continue;
    const meta = defByName.get(name);
    const toolBudget = homeToolTimeoutMs(name);
    const contract = registeredHomeTool(name);
    const tool: Tool<z.ZodTypeAny> = {
      name,
      description:
        meta?.description?.trim() ||
        `EnvoyHome sandboxed tool \`${name}\` (account jail).`,
      parameters: contract.parameters,
      output: contract.output,
      async execute(args) {
        try {
          const raw =
            args && typeof args === "object" && !Array.isArray(args)
              ? (args as Record<string, unknown>)
              : {};
          const output = await dispatch(name, raw);
          return { content: output };
        } catch (err) {
          return refusedToolResult(err);
        }
      },
      ...(toolBudget !== undefined ? { timeoutMs: toolBudget } : {}),
    };
    registry.register(tool);
  }
  return registry;
}

/**
 * Parent ToolRegistry — every tool `dispatchTool` supports for this turn.
 * Omit `task` when meshSubmitter will register the harness-native tool.
 */
export function buildParentToolRegistry(
  toolNames: string[],
  dispatch: HomeChildDispatch,
  catalog?: CompletionToolDef[],
): ToolRegistry {
  const registry = new ToolRegistry();
  const defByName = new Map((catalog ?? []).map((d) => [d.name, d]));
  for (const name of toolNames) {
    if (!name.trim() || name === "task") continue;
    const meta = defByName.get(name);
    const toolBudget = homeToolTimeoutMs(name);
    const contract = registeredHomeTool(name);
    const tool: Tool<z.ZodTypeAny> = {
      name,
      description:
        meta?.description?.trim() ||
        `EnvoyHome tool \`${name}\` (ApprovalSink + account jail).`,
      parameters: contract.parameters,
      output: contract.output,
      async execute(args) {
        try {
          const raw =
            args && typeof args === "object" && !Array.isArray(args)
              ? (args as Record<string, unknown>)
              : {};
          const output = await dispatch(name, raw);
          return { content: output };
        } catch (err) {
          return refusedToolResult(err);
        }
      },
      ...(toolBudget !== undefined ? { timeoutMs: toolBudget } : {}),
    };
    registry.register(tool);
  }
  return registry;
}

export interface CreateHomeMeshSubmitterOptions {
  model: ModelAdapter;
  allowTools: string[];
  dispatch: HomeChildDispatch;
  /** Sandbox root shown to ToolContext.cwd (informational for Home tools). */
  cwd: string;
  systemPromptPrefix?: string;
  parentSessionId?: string;
  /** Enriched defs for child native tool wire (V-P2-AGENT-10). */
  toolCatalogDefs?: CompletionToolDef[];
}

/** Real LocalMeshSubmitter with Home-jailed child Agents (depth 1 — no nested mesh). */
export function createHomeMeshSubmitter(
  opts: CreateHomeMeshSubmitterOptions,
): LocalMeshSubmitter {
  const allowTools = opts.allowTools.filter((t) => t.trim());
  const prefix = opts.systemPromptPrefix ?? "";
  return new LocalMeshSubmitter({
    workerPeerId: "envoyhome-local",
    buildSubagent: (input: SubagentInput) => {
      const session = new InMemorySession(newSessionId(), {
        cwd: opts.cwd,
        permissionMode: "read-only",
        startedAt: new Date().toISOString(),
      });
      const tools = buildHomeChildToolRegistry(
        allowTools,
        opts.dispatch,
        opts.toolCatalogDefs,
      );
      const hooks = new HookRegistry();
      const systemPrompt = [
        prefix,
        "You are an EnvoyHome turn-scoped sub-agent (§19.13 P2-E2).",
        `Capability tag: ${input.capabilityTag}`,
        `Objective: ${input.objective}`,
        `Allowed tools only: ${allowTools.join(", ") || "(none — answer from the objective)"}.`,
        allowTools.some((t) => t.startsWith("mcp__"))
          ? "Never call task, spawn_helper, exec, ha_*, mqtt_*, or browser."
          : allowTools.some((t) => t === "oasis_native" || t.startsWith("browser_"))
            ? "Never call task, spawn_helper, exec, ha_*, mqtt_*, mcp__*, or Home `browser`. Use read-only oasis_native / browser_* / web_search only."
            : "Never call task, spawn_helper, exec, ha_*, mqtt_*, mcp__*, or browser.",
        "When you need a tool, prefer native tool calling (`tool_calls` / `tool_use`). Use a ```envoyhome-tools fence with JSON [{tool,args}] only when native tools are unavailable.",
        "You MUST call tools for real work — do not only describe actions.",
        "For live web facts use web_search/web_research; do not fake fetch dates. Without a successful web tool this turn, say answers are model knowledge (未检索); after search, cite URLs from the tool result.",
      ]
        .filter((l) => l.length > 0)
        .join("\n");
      // Snapshot the child's declared tools *before* the constructor widens them.
      const declaredTools = tools.list().map((tool) => tool.name);
      const agent = new Agent({
        model: opts.model,
        tools,
        session,
        hooks,
        cwd: opts.cwd,
        maxCostUsd: input.costCeilingUsd,
        maxIterations: HOME_CHILD_MAX_ITERATIONS,
        // Children stay short — no silent continuation phases (Design 2026-11-23).
        maxContinuationPhases: 0,
        // Adapt Mesh tip: deny .env / .ssh / credentials even under writable cwd.
        protectCredentialFiles: true,
        retryPolicy: { ...DEFAULT_RETRY_POLICY, maxRetries: 0 },
        systemPrompt,
        // No meshSubmitter → child cannot spawn further task tools.
        ...(opts.parentSessionId ? { subagentOf: opts.parentSessionId } : {}),
      });
      // Keep the child registry exactly `allowTools` (see HARNESS_ALLOWED_AUTO_TOOLS).
      stripHarnessAutoTools(tools, declaredTools);
      return agent;
    },
  });
}

export function homeSubagentInput(objective: string): SubagentInput {
  return {
    objective: objective.slice(0, 8000),
    capabilityTag: "home-helper",
    costCeilingUsd: HOME_CHILD_COST_USD,
    deadlineMs: HOME_CHILD_DEADLINE_MS,
  };
}

export function textFromSubagentResult(result: SubagentResult): string {
  const parts: string[] = [];
  for (const b of result.content) {
    if (b.type === "text" && b.text.trim()) parts.push(b.text.trim());
  }
  return parts.join("\n").slice(0, 16_000);
}

export {
  HOME_CHILD_COST_USD,
  HOME_CHILD_DEADLINE_MS,
  HOME_CHILD_MAX_ITERATIONS,
  HOME_PARENT_MAX_ITERATIONS,
  HOME_PARENT_CONTINUATION_PHASES,
  HOME_SCHEDULE_MAX_TOOL_ROUNDS,
};
