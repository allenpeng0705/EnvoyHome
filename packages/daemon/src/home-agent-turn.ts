/**
 * Design §19.13 P2-E3 — parent turn via envoy-harness Agent → TurnEvent stream.
 */

import {
  Agent,
  DEFAULT_RETRY_POLICY,
  HookRegistry,
  type MeshSubmitter,
  type ModelAdapter,
  type TraceEvent,
  type Tracer,
} from "@envoymesh/envoy-harness";
import {
  appendMissingSandboxHandoffLines,
  applyReminderHonestyGuard,
  claimsActuationWithoutTools,
  dispatchTool,
  humanizeSandboxToolError,
  throwToolRefusal,
  isHomeOfferQuestion,
  BUILTIN_TOOLS,
  type HistoryMessage,
  type PlannedToolStep,
  type TurnDeps,
  type TurnEvent,
  type ToolInvokeStyle,
} from "@envoyhome/harness-host";
import type { CompletionToolDef } from "@envoyhome/providers";
import {
  HomeModelAdapter,
  buildParentToolRegistry,
  createHomeMeshSubmitter,
  homeTaskArgsToHarness,
  stripHarnessAutoTools,
  HOME_PARENT_MAX_ITERATIONS,
  HOME_PARENT_CONTINUATION_PHASES,
  clampParentMaxIterations,
  clampParentContinuationPhases,
  type HomeModelAdapterOptions,
} from "./home-harness-bridge.js";
import {
  SMART_HOME_ACTUATION_TOOLS,
  fenceParseOptsForTurn,
  filterCatalogDefs,
} from "./turn-tool-catalog.js";
import { mergeAnthropicSystem, prependOpenAISystem } from "./harness-openai-wire.js";
import type { OpenAIMessageWire } from "@envoyhome/providers";
import {
  HomeAgentSession,
  isHarnessAgentSystemPromptLeak,
} from "./home-agent-session.js";
import {
  TASK_MAX_PARALLEL,
  TASK_MAX_SUBAGENTS,
  defaultChildAllowForParent,
} from "./harness-subagents.js";

/** Stable incomplete footer when Agent hits maxIterations (attended continue UX). */
export const TURN_INCOMPLETE_CONTINUE_CUE =
  "Task incomplete (step limit). Reply **continue** to keep going.";

export const TURN_INCOMPLETE_ERROR =
  "This turn used too many steps. Reply **continue** to keep going, or try a shorter question.";

const HOME_SMART_HOME_TOOLS = [
  "ha_list_entities",
  "ha_list_services",
  "ha_get_state",
  "ha_call_service",
  "mqtt_subscribe",
  "mqtt_read",
  "mqtt_publish",
] as const;

const LOCAL_SQL_TOOLS = new Set(["sql_load", "sql_query"]);
/** Not on parent chat wire — locals misuse these when web_search fails (Design §9.5f). */
const PARENT_CHAT_TOOL_EXCLUDE = new Set(["exec", "http_fetch"]);

export function parentToolNamesForSurface(opts: {
  homeSurface: boolean;
  schedulesSurface: boolean;
  /**
   * V-HA-25 actuation on wire. When omitted + `homeSurface`, legacy tests include full HA set.
   * Production turns use `buildTurnToolCatalog` instead.
   */
  homeActuationNative?: boolean;
  /** Design §9.5h — ready MCP catalogue names (`mcp__…`). */
  mcpTools?: string[];
  /**
   * Design §9.5k / V-OFFICE-42 — when false, omit sql_load/sql_query.
   * When omitted, callers should pass an explicit ready bit from the daemon.
   */
  localSqlReady?: boolean;
}): string[] {
  if (opts.schedulesSurface) return ["schedule"];
  const sqlReady = opts.localSqlReady === true;
  const names = Object.keys(BUILTIN_TOOLS).filter(
    (n) =>
      n !== "task" &&
      !PARENT_CHAT_TOOL_EXCLUDE.has(n) &&
      (sqlReady || !LOCAL_SQL_TOOLS.has(n)),
  );
  if (opts.homeSurface) {
    const actuationOn =
      opts.homeActuationNative === true ||
      (opts.homeActuationNative === undefined && opts.homeSurface);
    for (const t of HOME_SMART_HOME_TOOLS) {
      if (SMART_HOME_ACTUATION_TOOLS.has(t) && !actuationOn) continue;
      if (!names.includes(t)) names.push(t);
    }
  }
  for (const t of opts.mcpTools ?? []) {
    if (t.startsWith("mcp__") && !names.includes(t)) names.push(t);
  }
  return names;
}

/** Native tool catalogue for harness-host `runTurn` (same allow-list as parent Agent). */
export function parentToolCatalogForSurface(
  opts: Parameters<typeof parentToolNamesForSurface>[0],
): CompletionToolDef[] {
  return parentToolNamesForSurface(opts).map((name) => ({
    name,
    description: `EnvoyHome tool ${name}`,
    parameters: { type: "object", additionalProperties: true },
  }));
}

export function parentAgentEnabled(): boolean {
  const v = (process.env.ENVOYHOME_PARENT_AGENT ?? "1").trim().toLowerCase();
  return v !== "0" && v !== "false" && v !== "off";
}

/** Live queue: Tracer.emit pushes; generator drains as Agent.run progresses. */
class LiveTurnEventQueue {
  private readonly pending: TurnEvent[] = [];
  private waiters: Array<() => void> = [];
  private closed = false;
  hadSchedulePropose = false;
  toolsDispatched = false;
  /** Tool outputs for §9.5d file Open chips (parent Agent path). */
  toolResults: Array<{ tool: string; output: string }> = [];

  push(ev: TurnEvent): void {
    if (ev.kind === "tool_result" && ev.tool && typeof ev.text === "string") {
      this.toolResults.push({ tool: ev.tool, output: ev.text });
    }
    this.pending.push(ev);
    const waiters = this.waiters.splice(0);
    for (const w of waiters) w();
  }

  close(): void {
    this.closed = true;
    const waiters = this.waiters.splice(0);
    for (const w of waiters) w();
  }

  async *drain(): AsyncGenerator<TurnEvent> {
    for (;;) {
      while (this.pending.length > 0) {
        yield this.pending.shift()!;
      }
      if (this.closed) return;
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
      });
    }
  }
}

class LiveTurnTracer implements Tracer {
  constructor(
    private readonly queue: LiveTurnEventQueue,
    private readonly lastModelToolStyle: { current?: ToolInvokeStyle },
  ) {}

  emit(event: TraceEvent): void {
    if (event.kind === "tool_call") {
      this.queue.toolsDispatched = true;
      if (event.call.name === "schedule") {
        const args = event.call.args;
        if (args && typeof args === "object" && !Array.isArray(args)) {
          const action = String((args as Record<string, unknown>).action ?? "").toLowerCase();
          // reschedule also surfaces ambiguous candidates — suppress intent-offer
          // so we do not emit a second schedule_candidates choice card.
          if (
            action === "propose" ||
            action === "reschedule" ||
            action === "" ||
            action === "create"
          ) {
            this.queue.hadSchedulePropose = true;
          }
        }
      }
      this.queue.push({
        kind: "tool_call",
        tool: event.call.name,
        text: JSON.stringify(event.call.args ?? {}),
        ...(this.lastModelToolStyle.current
          ? { toolInvokeStyle: this.lastModelToolStyle.current }
          : {}),
      });
      return;
    }
    if (event.kind === "tool_result") {
      const content =
        typeof event.result.content === "string"
          ? event.result.content
          : JSON.stringify(event.result.content);
      this.queue.push({
        kind: "tool_result",
        tool: event.toolName,
        text: content,
        ...(typeof event.durationMs === "number" && Number.isFinite(event.durationMs)
          ? { durationMs: event.durationMs }
          : {}),
      });
      return;
    }
    if (event.kind === "error") {
      this.queue.push({ kind: "error", text: event.message });
    }
  }
}

/**
 * Match runTurn home fallthrough order:
 * offer question → recover+dispatch → claimsActuation honesty → soft stash.
 */
async function finalizeHomeText(input: {
  raw: string;
  userText: string;
  deps: TurnDeps;
  toolLoop: boolean;
  queue: LiveTurnEventQueue;
}): Promise<void> {
  const { raw, userText, deps, toolLoop, queue } = input;
  const zhTurn =
    /[\u4e00-\u9fff]/.test(raw) || /[\u4e00-\u9fff]/.test(userText);

  const withScheduleOffer = (): string => {
    const offer =
      !queue.hadSchedulePropose && deps.scheduleIntentOffer
        ? deps.scheduleIntentOffer(userText)
        : undefined;
    if (offer) return `${raw.trimEnd()}\n\n${offer}`;
    return applyReminderHonestyGuard(raw, {
      hadSchedulePropose: queue.hadSchedulePropose,
      localeSample: `${userText}\n${raw}`,
    });
  };

  const withFileHandoffs = (body: string): string =>
    appendMissingSandboxHandoffLines(body, queue.toolResults);

  if (!toolLoop || queue.toolsDispatched) {
    queue.push({ kind: "text", text: withFileHandoffs(withScheduleOffer()) });
    return;
  }

  // 1. Multi-round offer question → stash pending; do not recover.
  if (isHomeOfferQuestion(raw)) {
    deps.onHomeProposalOffer?.(raw);
    queue.push({ kind: "text", text: withFileHandoffs(withScheduleOffer()) });
    return;
  }

  // 2. Recover concrete home tools BEFORE claimsActuation honesty (match runTurn).
  const recovered: PlannedToolStep[] = deps.recoverHomeTools?.(raw) ?? [];
  if (recovered.length > 0) {
    for (const step of recovered) {
      queue.push({
        kind: "tool_call",
        tool: step.tool,
        text: JSON.stringify(step.args),
      });
      const result = await dispatchTool(deps, {
        tool: step.tool,
        args: step.args,
        ...(step.summary !== undefined ? { summary: step.summary } : {}),
      });
      if (!result.ok) {
        queue.push({
          kind: "error",
          text: humanizeSandboxToolError(step.tool, result.reason) ?? result.reason,
        });
        return;
      }
      queue.toolsDispatched = true;
      queue.push({ kind: "tool_result", tool: step.tool, text: result.output });
    }
    const honesty = zhTurn
      ? `已提交「${recovered[0]?.summary || recovered[0]?.tool}」— 请在 Approvals 中确认后生效。`
      : `Submitted “${recovered[0]?.summary || recovered[0]?.tool}” — Allow in Approvals to apply.`;
    queue.push({ kind: "text", text: honesty });
    return;
  }

  // 3. Honesty: claimed actuation with no tools / no recover.
  if (claimsActuationWithoutTools(raw)) {
    queue.push({
      kind: "text",
      text: zhTurn
        ? "我还没有真正提交 Approvals 请求。请再说一次具体设备与操作（例如「把走廊恒温器调到 24 度」），或直接在家庭对话里重试。"
        : "I did not actually submit an Approvals request. Please restate the device and action (e.g. “set hallway thermostat to 24”), or try again in Home chat.",
    });
    return;
  }

  // 4. Soft offer / mention → stash for later affirmation.
  deps.onHomeProposalOffer?.(raw);
  queue.push({ kind: "text", text: withFileHandoffs(withScheduleOffer()) });
}

export interface RunAgentTurnInput {
  userText: string;
  history: HistoryMessage[];
  deps: TurnDeps;
  sessionDir: string;
  sessionId: string;
  turnId: string;
  toolLoop?: boolean;
  abortSignal?: AbortSignal;
  /**
   * Per-call Agent.maxIterations. Interactive defaults to HOME_PARENT_MAX_ITERATIONS;
   * schedule agentTurn MUST pass stored maxToolRounds (≤ HOME_SCHEDULE_MAX_TOOL_ROUNDS).
   */
  maxIterations?: number;
  /**
   * Silent in-run continuation phases (Design 2026-11-23). Attended defaults to
   * HOME_PARENT_CONTINUATION_PHASES; schedule/unattended MUST pass 0 from TurnService.
   * Distinct from the outer one-hop auto-continue — cue still fires only after
   * phases exhaust and `stopReason: "max_iterations"`.
   */
  maxContinuationPhases?: number;
  /** Extra system lines (e.g. resume-after-cap preamble). */
  resumePreamble?: string;
  /** Fired when the loop throws on max iterations (before partial/error emit). */
  onIterationCap?: () => void | Promise<void>;
  /**
   * When false, suppress the “reply continue” cue (TurnService will auto-continue).
   * Default true. Callers that omit the cue MUST emit it later if auto-hop does not run.
   */
  emitIncompleteCue?: boolean;
  /** Override model (tests). */
  model?: ModelAdapter;
  meshSubmitter?: MeshSubmitter;
  /** Ready MCP tool names for this turn (§9.5h). */
  mcpTools?: string[];
  /** Design §9.5k / V-OFFICE-42 — DuckDB ready → include sql_load/sql_query. */
  localSqlReady?: boolean;
  /** When set, overrides `parentToolNamesForSurface` (per-turn catalogue). */
  registryToolNames?: string[];
  /** Enriched native descriptions (V-P2-AGENT-10). */
  toolCatalogDefs?: CompletionToolDef[];
  /** Phase C — widen child read-only web when harness browser pack is on the parent. */
  harnessBrowserPack?: boolean;
}

/**
 * Last assistant text in the session — the fallback answer when the loop stops
 * on its iteration cap (the harness returns an empty `content` there).
 */
function lastAssistantText(session: HomeAgentSession): string {
  const last = [...session.messages].reverse().find((m) => m.role === "assistant");
  if (!last) return "";
  return last.content
    .filter((b): b is { type: "text"; text: string } => b.type === "text")
    .map((b) => b.text.trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

/**
 * Build + run parent Agent; yield TurnEvents as Tracer fires (live),
 * then final text after home recover / honesty (same order as runTurn).
 */
export async function* runAgentTurn(
  input: RunAgentTurnInput,
): AsyncGenerator<TurnEvent> {
  const {
    userText,
    history,
    deps,
    sessionDir,
    sessionId,
    turnId,
    toolLoop = false,
  } = input;

  const homeSurface = deps.ctx.policy_snapshot.homeSurface === true;
  const schedulesSurface = deps.ctx.policy_snapshot.schedulesSurface === true;
  const toolNames =
    input.registryToolNames ??
    parentToolNamesForSurface({
      homeSurface,
      schedulesSurface,
      ...(input.mcpTools?.length ? { mcpTools: input.mcpTools } : {}),
      localSqlReady: input.localSqlReady === true,
    });
  const catalogDefs = input.toolCatalogDefs ?? deps.toolCatalog;

  const lastModelToolStyle: { current?: ToolInvokeStyle } = {};

  const fenceOpts = fenceParseOptsForTurn({
    ctx: deps.ctx,
    localSqlReady: input.localSqlReady === true,
    // Exec/http_fetch are workflow-only — not on parent native wire; fence would invite shell for web retries.
    allowExec: false,
    allowHttpFetch: false,
  });

  const adapterOpts: HomeModelAdapterOptions = {
    allowSandbox: fenceOpts.allowSandbox !== false,
    schedulesOnly: fenceOpts.schedulesOnly === true,
    allowSmartHomeRead: fenceOpts.allowSmartHomeRead === true,
    allowSmartHomeActuation: fenceOpts.allowSmartHomeActuation === true,
    allowExec: fenceOpts.allowExec === true,
    allowHttpFetch: fenceOpts.allowHttpFetch === true,
    ...(fenceOpts.allowLocalSql ? { allowLocalSql: true } : {}),
    normalizeTaskArgs: true,
    shouldUseNativeTools: () => {
      try {
        deps.provider.ensurePicked(userText);
      } catch {
        return true;
      }
      return deps.provider.pickedSupportsNativeTools();
    },
    toolWire: () => {
      try {
        deps.provider.ensurePicked(userText);
      } catch {
        return "openai" as const;
      }
      return deps.provider.pickedToolWire();
    },
    onToolInvokeStyle: (style) => {
      lastModelToolStyle.current = style;
    },
  };

  const model =
    input.model ??
    new HomeModelAdapter(async (req) => {
      const standing = deps.ctx.standing_inject?.trim() ?? "";
      const withStanding = standing
        ? [{ role: "system" as const, content: standing }, ...req.messages]
        : req.messages;
      let openaiMessages = req.openaiMessages;
      let anthropicWire = req.anthropicWire;
      if (standing && Array.isArray(openaiMessages) && openaiMessages.length > 0) {
        openaiMessages = prependOpenAISystem(
          openaiMessages as OpenAIMessageWire[],
          standing,
        );
      }
      if (standing && anthropicWire) {
        anthropicWire = mergeAnthropicSystem(
          anthropicWire as { system?: string; messages: Array<Record<string, unknown>> },
          standing,
        );
      }
      const out = await deps.provider.complete({
        ...req,
        messages: withStanding,
        ...(openaiMessages !== undefined ? { openaiMessages } : {}),
        ...(anthropicWire !== undefined ? { anthropicWire } : {}),
        maxTokens: req.maxTokens ?? 2048,
      });
      return {
        text: out.text ?? "",
        model: out.model,
        ...(out.toolCalls !== undefined ? { toolCalls: out.toolCalls } : {}),
        ...(out.usage !== undefined ? { usage: out.usage } : {}),
      };
    }, adapterOpts);

  const tools = buildParentToolRegistry(
    toolNames,
    async (tool, args) => {
    const normalized =
      tool === "task" ? (homeTaskArgsToHarness(args) as Record<string, unknown>) : args;
    const result = await dispatchTool(deps, { tool, args: normalized });
    if (!result.ok) throwToolRefusal(result);
    return result.output;
  },
    catalogDefs,
  );

  // Seed user/assistant only. Harness Agent injects systemPrompt itself; a prior
  // system row (error, or leaked prompt) would suppress that inject.
  const session = new HomeAgentSession({
    id: sessionId,
    sessionDir,
    cwd: deps.ctx.sandbox_root,
    turnId,
    userAlreadyPersisted: true,
    history: history
      .filter(
        (h) =>
          (h.role === "user" || h.role === "assistant") &&
          !isHarnessAgentSystemPromptLeak(h.content),
      )
      .map((h) => ({
        role: h.role as "user" | "assistant",
        content: h.content,
      })),
  });

  const childAllow = defaultChildAllowForParent({
    harnessBrowserPack: input.harnessBrowserPack === true,
  });
  const childCatalogDefs =
    catalogDefs !== undefined ? filterCatalogDefs({ registryNames: toolNames, defs: catalogDefs }, childAllow) : undefined;
  const mesh =
    input.meshSubmitter ??
    createHomeMeshSubmitter({
      model,
      allowTools: childAllow,
      ...(childCatalogDefs?.length ? { toolCatalogDefs: childCatalogDefs } : {}),
      cwd: deps.ctx.sandbox_root,
      parentSessionId: sessionId,
      dispatch: async (tool, args) => {
        if (tool === "task" || tool === "spawn_helper") {
          throw new Error(`envoyhome.tool_unavailable: helper allow-list excludes ${tool}`);
        }
        const result = await dispatchTool(deps, { tool, args });
        if (!result.ok) throwToolRefusal(result);
        return result.output;
      },
    });

  const queue = new LiveTurnEventQueue();
  const tracer = new LiveTurnTracer(queue, lastModelToolStyle);
  const hooks = new HookRegistry();
  const systemPrompt = [
    "You are EnvoyHome, the household agent (Design §19.13 P2-E3).",
    schedulesSurface
      ? "This is Schedules chat — only use the schedule tool."
      : `Available tools: ${toolNames.join(", ")}, and task (harness sub-agents).`,
    "When you need a tool, call it via the model's native tool API (`tools` / `tool_calls` or Anthropic `tool_use`). Use a ```envoyhome-tools fence only when native tools are unavailable.",
    "For file, web, schedule, smart-home, or memory tasks you MUST call the matching tool — do not only describe what you would do.",
    "For time-sensitive web facts (news, rankings, prices, showtimes): call web_search or web_research first — never exec, http_fetch, or shell curls as a substitute. For a specific site after search, use web_extract, oasis_native, or browser. Prefer oasis_native / oasis_* / browser_* (envoy-harness) for managed Oasis when listed; use Home `browser` for dynamic form cards (propose_form / apply_form) and household SSRF policy. Do not invent fetch dates or claim a site (e.g. 豆瓣) without tool URLs. If you answer without a successful web tool in this turn, label time-sensitive claims as model knowledge (未检索 / not from live search) and cite at least two https URLs from the tool JSON after a successful search.",
    "After web_search, read timingSummary and elapsedMs for how long the tool ran. Never tell the user you waited for budgetMs or any limit field — those are caps, not elapsed time. If timingSummary says failed after ~8s, do not claim 120s.",
    ...(input.resumePreamble?.trim() ? [input.resumePreamble.trim()] : []),
  ].join("\n");

  const maxIterations =
    typeof input.maxIterations === "number" && Number.isFinite(input.maxIterations)
      ? clampParentMaxIterations(input.maxIterations)
      : HOME_PARENT_MAX_ITERATIONS;
  const maxContinuationPhases =
    typeof input.maxContinuationPhases === "number" &&
    Number.isFinite(input.maxContinuationPhases)
      ? clampParentContinuationPhases(input.maxContinuationPhases)
      : HOME_PARENT_CONTINUATION_PHASES;
  const emitIncompleteCue = input.emitIncompleteCue !== false;

  // Snapshot Home's declared surface before the constructor widens it.
  const declaredTools = tools.list().map((tool) => tool.name);

  const agent = new Agent({
    model,
    tools,
    session,
    hooks,
    cwd: deps.ctx.sandbox_root,
    maxIterations,
    maxContinuationPhases,
    maxSubagents: TASK_MAX_SUBAGENTS,
    maxParallelToolCalls: TASK_MAX_PARALLEL,
    // Adapt Mesh tip: deny .env / .ssh / credentials even under writable cwd.
    protectCredentialFiles: true,
    retryPolicy: { ...DEFAULT_RETRY_POLICY, maxRetries: 0 },
    systemPrompt,
    meshSubmitter: mesh,
    tracer,
    ...(input.abortSignal ? { abortSignal: input.abortSignal } : {}),
  });
  // The constructor also adds `wait_inbox`, `todo_write`, `workflow`, and the
  // `spawn_agent` alias family; keep only `HARNESS_ALLOWED_AUTO_TOOLS`.
  stripHarnessAutoTools(tools, declaredTools);

  const runPromise = (async () => {
    /**
     * Iteration cap: since envoy-harness `4d2905f` the loop *returns*
     * `stopReason: "max_iterations"` instead of throwing, so this branch — not
     * the `catch` regex — is the live path. Keep the catch for other failures
     * and older harness builds.
     */
    const finishCappedTurn = async (): Promise<void> => {
      try {
        await input.onIterationCap?.();
      } catch {
        /* marker best-effort */
      }
      const partial = lastAssistantText(session);
      let emittedPartial = false;
      if (partial) {
        try {
          const rawOut = emitIncompleteCue
            ? `${partial.trimEnd()}\n\n${TURN_INCOMPLETE_CONTINUE_CUE}`
            : partial;
          await finalizeHomeText({
            raw: rawOut,
            userText,
            deps,
            toolLoop,
            queue,
          });
          emittedPartial = true;
        } catch {
          /* fall through to soft error */
        }
      }
      if (!emittedPartial && emitIncompleteCue) {
        queue.push({
          kind: "error",
          text: TURN_INCOMPLETE_ERROR,
        });
      }
      // When emitIncompleteCue is false, TurnService auto-continues — no stop cue.
    };

    try {
      const result = await agent.run(userText);
      if (result.stopReason === "max_iterations") {
        await finishCappedTurn();
        return;
      }
      const finalText = result.content
        .filter((b): b is { type: "text"; text: string } => b.type === "text")
        .map((b) => b.text.trim())
        .filter(Boolean)
        .join("\n")
        .trim();
      let raw = finalText;
      if (!raw) {
        raw = lastAssistantText(session);
      }
      if (raw) {
        await finalizeHomeText({
          raw,
          userText,
          deps,
          toolLoop,
          queue,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Older harness builds throw on the cap; prefer the last assistant text.
      if (/exceeded max iterations/i.test(message)) {
        await finishCappedTurn();
      } else {
        queue.push({ kind: "error", text: message });
      }
    } finally {
      queue.close();
    }
  })();

  try {
    for await (const ev of queue.drain()) {
      yield ev;
    }
  } finally {
    await runPromise;
  }
}
