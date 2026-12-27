/**
 * Per-turn native + fence tool catalogue (Design §19.13 `2026-12-15d` / `2026-12-15e`).
 * One builder from `home.listWorkflowTools` metadata — agent core first, HA/MCP conditional.
 */

import type { CompletionToolDef } from "@envoyhome/providers";
import {
  homeToolParameters,
  parseAssistantToolCalls,
  type ParseToolCallsOptions,
  type TurnContext,
} from "@envoyhome/harness-host";
import {
  listWorkflowTools,
  type WorkflowToolInfo,
} from "./workflow-tools.js";
import type { RiskTier } from "@envoyhome/harness-host";
import {
  computeHomeActuationNative,
  type SessionPurpose,
} from "./home-intent.js";

export const SMART_HOME_READ_TOOLS = new Set([
  "ha_list_entities",
  "ha_list_services",
  "ha_get_state",
  "mqtt_subscribe",
  "mqtt_read",
]);

export const SMART_HOME_ACTUATION_TOOLS = new Set([
  "ha_call_service",
  "mqtt_publish",
]);

/** Same cap as standing MCP tips in TurnService (Design §19.13 token budget). */
export const TURN_CATALOG_MCP_WIRE_CAP = 48;

const HARNESS_NATIVE_EXCLUDE = new Set(["suggest_follow_ups"]);

/** Parent Agent / chat — web_search + browser cover network; exec/http_fetch confuse locals and need opaque approvals. */
const PARENT_CHAT_NATIVE_EXCLUDE = new Set(["exec", "http_fetch"]);

export type BuildTurnToolCatalogInput = {
  sessionPurpose: SessionPurpose;
  homeSurface: boolean;
  schedulesSurface: boolean;
  homeActuationNative: boolean;
  localSqlReady: boolean;
  /** Parent Agent registers `task` via harness — omit from registry names unless runTurn fallback. */
  includeTaskForRunTurn?: boolean;
  listWorkflowToolsInput: Parameters<typeof listWorkflowTools>[0];
  /** Ready MCP names this turn (catalogue already scoped when hub lists enabled only). */
  readyMcpNames?: ReadonlySet<string>;
  /** Phase B — harness Oasis/Playwright pack (browser enabled + Oasis ready). */
  harnessBrowserPack?: boolean;
};

export type TurnToolCatalog = {
  /** Names for `buildParentToolRegistry` (excludes harness `task`). */
  registryNames: string[];
  defs: CompletionToolDef[];
};

export function filterCatalogDefs(
  catalog: TurnToolCatalog,
  names: readonly string[],
): CompletionToolDef[] {
  const allow = new Set(names);
  return catalog.defs.filter((d) => allow.has(d.name));
}

function workflowInfoToDef(info: WorkflowToolInfo): CompletionToolDef {
  let description = info.summary?.trim() || `EnvoyHome tool ${info.name}`;
  if (info.sampleArgs && Object.keys(info.sampleArgs).length > 0) {
    description = `${description} Example args: ${JSON.stringify(info.sampleArgs)}`;
  }
  const parameters: Record<string, unknown> =
    info.parameters ??
    homeToolParameters(info.name) ??
    { type: "object", additionalProperties: true };
  return { name: info.name, description, parameters };
}

function includeSmarthomeTool(
  name: string,
  input: BuildTurnToolCatalogInput,
): boolean {
  if (!input.homeSurface) return false;
  if (SMART_HOME_ACTUATION_TOOLS.has(name)) return input.homeActuationNative;
  if (SMART_HOME_READ_TOOLS.has(name)) return true;
  return false;
}

function includeBuiltinForSurface(
  name: string,
  input: BuildTurnToolCatalogInput,
): boolean {
  if (HARNESS_NATIVE_EXCLUDE.has(name)) return false;
  if (PARENT_CHAT_NATIVE_EXCLUDE.has(name)) return false;
  if (input.schedulesSurface) return name === "schedule";
  if (name === "task") {
    return input.includeTaskForRunTurn === true;
  }
  if ((name === "sql_load" || name === "sql_query") && !input.localSqlReady) {
    return false;
  }
  return true;
}

/** Filter + order: agent builtins / MCP / skills tools, then conditional smarthome (Design agent-first). */
export async function buildTurnToolCatalog(
  input: BuildTurnToolCatalogInput,
): Promise<TurnToolCatalog> {
  const all = await listWorkflowTools(input.listWorkflowToolsInput);
  const mcpAllow = input.readyMcpNames;

  const agentCore: WorkflowToolInfo[] = [];
  const smartHome: WorkflowToolInfo[] = [];
  const mcpTools: WorkflowToolInfo[] = [];

  for (const info of all) {
    if (!info.available) continue;
    if (info.name.startsWith("skill:")) continue;
    if (!includeBuiltinForSurface(info.name, input)) continue;
    if (info.source === "smarthome") {
      if (!includeSmarthomeTool(info.name, input)) continue;
      smartHome.push(info);
      continue;
    }
    if (info.name.startsWith("mcp__")) {
      if (mcpAllow && !mcpAllow.has(info.name)) continue;
      mcpTools.push(info);
      continue;
    }
    agentCore.push(info);
  }

  agentCore.sort((a, b) => a.name.localeCompare(b.name));
  smartHome.sort((a, b) => a.name.localeCompare(b.name));
  mcpTools.sort((a, b) => a.name.localeCompare(b.name));

  const mcpOnWire =
    mcpTools.length > TURN_CATALOG_MCP_WIRE_CAP
      ? mcpTools.slice(0, TURN_CATALOG_MCP_WIRE_CAP)
      : mcpTools;

  let harnessDefs: CompletionToolDef[] = [];
  if (input.harnessBrowserPack === true && !input.schedulesSurface) {
    const { harnessBrowserCatalogDefs, isHarnessBrowserPackEnabled } = await import(
      "./home-harness-browser-tools.js"
    );
    if (isHarnessBrowserPackEnabled()) {
      harnessDefs = harnessBrowserCatalogDefs();
    }
  }

  const harnessRows: WorkflowToolInfo[] = harnessDefs.map((d) => ({
    name: d.name,
    risk: "network" as RiskTier,
    source: "builtin",
    summary: d.description ?? `EnvoyHome harness tool ${d.name}`,
    available: true,
    ...(d.parameters ? { parameters: d.parameters } : {}),
  }));
  const ordered = [...agentCore, ...harnessRows, ...smartHome, ...mcpOnWire];
  const defs = ordered.map(workflowInfoToDef);
  if (input.harnessBrowserPack === true) {
    const browserDef = defs.find((d) => d.name === "browser");
    if (browserDef) {
      browserDef.description =
        "Household §9.5g browser on managed Oasis — form cards (propose_form/apply_form), handoff, snapshots/act/verify. Prefer oasis_native / browser_* harness tools for generic browsing when listed.";
    }
  }
  const registryNames = ordered
    .map((t) => t.name)
    .filter((n) => n !== "task");

  return { registryNames, defs };
}

export { computeHomeActuationNative };

/** True when ```envoyhome-tools fence parsing would accept `toolName` (V-P2-AGENT-10 parity). */
export function fenceWouldAcceptTool(
  toolName: string,
  fenceOpts: ParseToolCallsOptions,
): boolean {
  const fence = [
    "probe",
    "```envoyhome-tools",
    JSON.stringify([{ tool: toolName, args: {} }]),
    "```",
  ].join("\n");
  const sandboxish =
    fenceOpts.allowSandbox === true ||
    toolName.startsWith("ha_") ||
    toolName.startsWith("mqtt_") ||
    toolName.startsWith("oasis_") ||
    toolName.startsWith("browser_") ||
    toolName === "schedule" ||
    toolName === "ask_user" ||
    toolName === "session_plan" ||
    toolName.startsWith("mcp__");
  const parseOpts: ParseToolCallsOptions = { ...fenceOpts };
  if (sandboxish) parseOpts.allowSandbox = true;
  const parsed = parseAssistantToolCalls(fence, parseOpts);
  return parsed.tools.some((t) => t.tool === toolName);
}

/** Every native catalogue name must be fence-parseable under the same turn opts. */
export function assertCatalogFenceParity(
  catalog: TurnToolCatalog,
  fenceOpts: ParseToolCallsOptions,
): void {
  for (const name of catalog.registryNames) {
    if (!fenceWouldAcceptTool(name, fenceOpts)) {
      throw new Error(
        `catalog/fence drift: ${name} on native wire but rejected by fence parse`,
      );
    }
  }
  for (const act of SMART_HOME_ACTUATION_TOOLS) {
    if (catalog.registryNames.includes(act)) continue;
    if (fenceWouldAcceptTool(act, fenceOpts)) {
      throw new Error(`catalog/fence drift: fence accepts actuation ${act} but native omitted`);
    }
  }
}

export function fenceParseOptsForTurn(input: {
  ctx: TurnContext;
  localSqlReady?: boolean;
  allowExec?: boolean;
  allowHttpFetch?: boolean;
}): ParseToolCallsOptions {
  const ps = input.ctx.policy_snapshot;
  const schedulesOnly = ps.schedulesSurface === true;
  return {
    allowSandbox: !schedulesOnly,
    schedulesOnly,
    allowSmartHomeRead: ps.homeSurface === true,
    allowSmartHomeActuation: ps.homeActuationNative === true,
    allowExec: input.allowExec === true,
    allowHttpFetch: input.allowHttpFetch === true,
    ...(input.localSqlReady ? { allowLocalSql: true } : {}),
  };
}