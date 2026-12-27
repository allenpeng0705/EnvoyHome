/**
 * Phase B — expose envoy-harness Oasis / Playwright tools on the parent Agent wire
 * behind Home ApprovalSink + privacy (see design_doc/agreed/Oasis-via-Envoy-Harness.md).
 */

import {
  BROWSER_TOOLS,
  InMemorySession,
  ToolRegistry,
  expandSandboxPolicyForDomainTool,
  newSessionId,
  policyFromMode,
  registerOasisMcpTools,
  zodToJsonSchema,
  type Tool,
  type ToolContext,
  type ToolResult,
} from "@envoymesh/envoy-harness";
import type { CompletionToolDef } from "@envoyhome/providers";
import { registerToolSpec } from "@envoyhome/harness-host";

const HARNESS_BROWSER_TOOL = new Map<string, Tool>(BROWSER_TOOLS.map((t) => [t.name, t]));

let mcpRegistry: ToolRegistry | undefined;
let specsRegistered = false;

function oasisMcpOn(): boolean {
  return process.env.ENVOY_OASIS_MCP !== "0";
}

function harnessBrowserPackEnabled(): boolean {
  const v = (process.env.ENVOYHOME_HARNESS_BROWSER_PACK ?? "1").trim().toLowerCase();
  return v !== "0" && v !== "false" && v !== "off";
}

export function isHarnessBrowserPackEnabled(): boolean {
  return harnessBrowserPackEnabled();
}

/** Names on the parent wire when the browser pack is enabled (excludes Home `browser`). */
export function harnessBrowserWireToolNames(): string[] {
  if (!harnessBrowserPackEnabled()) return [];
  const names = BROWSER_TOOLS.map((t) => t.name);
  if (!oasisMcpOn()) return names;
  const reg = ensureMcpToolRegistry();
  for (const t of reg.list()) {
    if (t.name.startsWith("mcp__") && t.name.includes("__oasis")) {
      names.push(t.name);
    }
  }
  return names;
}

function ensureMcpToolRegistry(): ToolRegistry {
  if (!mcpRegistry) {
    mcpRegistry = new ToolRegistry();
    if (oasisMcpOn()) registerOasisMcpTools(mcpRegistry);
  }
  return mcpRegistry;
}

export function isHarnessBrowserToolName(name: string): boolean {
  if (HARNESS_BROWSER_TOOL.has(name)) return true;
  if (name.startsWith("mcp__") && name.includes("__oasis")) {
    return ensureMcpToolRegistry().has(name);
  }
  return false;
}

export function ensureHarnessBrowserToolSpecs(): void {
  if (specsRegistered) return;
  const spec = {
    risk: "network" as const,
    grantable: true,
    attendedAllow: true,
  };
  for (const t of BROWSER_TOOLS) {
    registerToolSpec({ name: t.name, ...spec });
  }
  if (oasisMcpOn()) {
    for (const t of ensureMcpToolRegistry().list()) {
      if (t.name.startsWith("mcp__")) {
        registerToolSpec({ name: t.name, ...spec });
      }
    }
  }
  specsRegistered = true;
}

export function harnessBrowserCatalogDefs(): CompletionToolDef[] {
  ensureHarnessBrowserToolSpecs();
  const defs: CompletionToolDef[] = [];
  for (const t of BROWSER_TOOLS) {
    defs.push({
      name: t.name,
      description: t.description.trim(),
      parameters: zodToJsonSchema(t.parameters),
    });
  }
  if (oasisMcpOn()) {
    for (const t of ensureMcpToolRegistry().list()) {
      if (!t.name.startsWith("mcp__")) continue;
      defs.push({
        name: t.name,
        description: t.description.trim(),
        parameters: zodToJsonSchema(t.parameters),
      });
    }
  }
  return defs;
}

export function harnessBrowserToolZod(name: string): Tool["parameters"] | undefined {
  const t = resolveHarnessBrowserTool(name);
  return t?.parameters;
}

function resolveHarnessBrowserTool(name: string): Tool | undefined {
  const direct = HARNESS_BROWSER_TOOL.get(name);
  if (direct) return direct;
  if (name.startsWith("mcp__")) return ensureMcpToolRegistry().get(name);
  return undefined;
}

export type RunHarnessBrowserToolInput = {
  tool: string;
  args: Record<string, unknown>;
  cwd: string;
  /** Home restricted → harness read-only policy. */
  toolPolicy: "standard" | "restricted";
  abortSignal?: AbortSignal;
};

function formatHarnessToolResult(result: ToolResult<unknown>): string {
  const content = result.content;
  if (typeof content === "string") return content;
  if (content === undefined || content === null) return "";
  try {
    return JSON.stringify(content);
  } catch {
    return String(content);
  }
}

export async function runHarnessBrowserTool(input: RunHarnessBrowserToolInput): Promise<string> {
  const tool = resolveHarnessBrowserTool(input.tool);
  if (!tool) {
    throw new Error(`envoyhome.tool_unavailable: harness browser tool ${input.tool}`);
  }
  const mode = input.toolPolicy === "restricted" ? "read-only" : "workspace-write";
  let sandboxPolicy = policyFromMode(mode, input.cwd);
  sandboxPolicy = expandSandboxPolicyForDomainTool(sandboxPolicy, input.tool, input.cwd);

  const session = new InMemorySession(newSessionId(), {
    cwd: input.cwd,
    permissionMode: mode,
    startedAt: new Date().toISOString(),
  });

  const ctx: ToolContext = {
    cwd: input.cwd,
    session,
    abortSignal: input.abortSignal ?? AbortSignal.timeout(600_000),
    sandboxPolicy,
  };

  const parsed = tool.parameters.safeParse(input.args);
  if (!parsed.success) {
    const message = parsed.error.issues.map((i) => i.message).join("; ");
    throw new Error(`envoyhome.bad_params: ${input.tool}: ${message}`);
  }

  const result = await tool.execute(parsed.data, ctx);
  if (result.isError) {
    const msg = formatHarnessToolResult(result);
    throw new Error(msg || `envoyhome.tool_unavailable: ${input.tool} failed`);
  }
  return formatHarnessToolResult(result);
}