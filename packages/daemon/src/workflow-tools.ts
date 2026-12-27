// Workflow tool catalogue + extended dispatch — Design §7 (2026-10-15b).

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import {
  BUILTIN_TOOLS,
  registerToolSpec,
  type RiskTier,
  type ToolSpec,
} from "@envoyhome/harness-host";
import {
  HA_TOOLS,
  MQTT_TOOLS,
  assertActuationAllowed,
  createHaClient,
  createMqttClient,
  type ResolvedObjectHandle,
} from "@envoyhome/smarthome";
import type { ActuationService } from "./actuation-service.js";
import type { ChannelService } from "./channels/service.js";
import {
  DOCUMENT_EXTRACT_MAX_SOURCE_BYTES,
  DOCUMENT_TEXT_EXTRACTOR_ID,
  assertExtractOutputPath,
  defaultExtractUri,
  extractDocumentText,
  isExtractableExtension,
} from "./document-extract.js";
import {
  assertExportOutputPath,
  defaultExportUri,
  EXPORT_FORMATS,
  exportDocument,
  exportMimeType,
  isExportEnginePreference,
  isExportFormat,
  loadOfficeThemeFromDir,
  detectMasterPptxNote,
  markdownNeedsJsPptx,
  resolveExportEnginePreference,
  resolveOfficeTheme,
  type OfficeTheme,
} from "./document-export.js";
import {
  assertTableCaps,
  assertTableOutputPath,
  defaultTableUri,
  isTableTransformOp,
  isTableTransformStepOp,
  parseCsvText,
  parseGfmTable,
  runTableTransform,
  tableToCsv,
  tableToGfm,
  TABLE_TRANSFORM_OPS,
  TABLE_TRANSFORM_TIMEOUT_MS,
  type TableData,
  type TableTransformArgs,
} from "./table-transform.js";
import { runSqlLoad, runSqlQuery } from "./localsql-run.js";
import { LOCALSQL_TIMEOUT_MS } from "./localsql-policy.js";
import { isLocalSqlRuntimeReady } from "./localsql-install.js";
import {
  assertChartOutputPath,
  defaultChartUri,
  extractChartSeries,
  isChartType,
  renderChartPng,
  CHART_TYPES,
  CHART_TABLE_TIMEOUT_MS,
} from "./chart-table.js";
import {
  assertDiagramOutputPath,
  assertSafeMermaidSource,
  defaultDiagramUri,
  renderDiagramPng,
  DIAGRAM_KINDS,
  DIAGRAM_TIMEOUT_MS,
} from "./render-diagram.js";
import {
  assertRenderTableOutputPath,
  defaultRenderTableUri,
  renderTablePng,
  RENDER_TABLE_TIMEOUT_MS,
} from "./render-table-image.js";
import ExcelJS from "exceljs";
import { resolveSandboxPath, type WorkspaceMode } from "./fs-jail.js";
import { isHomeAssistantReady, isMqttReady } from "./home-intent.js";
import type { HomePaths } from "./home-paths.js";
import { assertPublicHttpsUrl } from "./skill-remote.js";
import type { SkillService } from "./skills.js";
import {
  filterEpisodicAgainstStanding,
  filterKnowledgeAgainstStanding,
  type MemoryFacade,
} from "@envoyhome/memory";
import type { WebSearchService } from "./web-search.js";
import type { BrowserControlService } from "./browser-control.js";
import {
  parseMcpCatalogueToolName,
  riskFromAnnotations,
  type McpHub,
} from "./mcp-hub.js";
import { describeScheduleSpec } from "./schedule/chat-card.js";
import { formatProposeFailure, type ScheduleService } from "./schedule/service.js";
import { resolveAndValidateUserSchedulePayload } from "./schedule/resolve-user-payload.js";
import type { WorkflowStore } from "./workflows.js";

type WorkspaceOpts = {
  workspaceRoot?: string | null;
  workspaceMode?: WorkspaceMode | null;
  workspaceMounts?: Array<{ id: string; hostPath: string; mode: WorkspaceMode }> | null;
};

function toolPathOpts(
  paths: HomePaths,
  accountId: string,
  ws: WorkspaceOpts | undefined,
  write: boolean,
  path: string,
): Parameters<typeof resolveSandboxPath>[0] {
  return {
    accountFilesRoot: paths.accountFiles(accountId),
    shareRoot: paths.shareDir,
    path,
    write,
    workspaceMounts: ws?.workspaceMounts ?? null,
    workspaceRoot: ws?.workspaceRoot ?? null,
    workspaceMode: ws?.workspaceMode ?? null,
  };
}

export type WorkflowToolSource = "builtin" | "skill" | "smarthome" | "mcp";

export interface WorkflowToolInfo {
  name: string;
  risk: RiskTier;
  source: WorkflowToolSource;
  summary: string;
  sampleArgs?: Record<string, unknown>;
  /**
   * JSON Schema advertised to the model. MCP tools carry the server's
   * inputSchema; builtins are filled from the harness-host contract.
   */
  parameters?: Record<string, unknown>;
  /**
   * Known discrete values for an arg key → Settings uses a dropdown.
   * For values that depend on another arg (e.g. service ← domain), see `argChoiceGroups`.
   */
  argChoices?: Record<string, string[]>;
  /**
   * Dependent choice tables: childArg → { parentValue → childValues[] }.
   * Pair with `argChoiceDependsOn` (default parent key `domain` when omitted for `service`).
   */
  argChoiceGroups?: Record<string, Record<string, string[]>>;
  argChoiceDependsOn?: Record<string, string>;
  available: boolean;
  unavailableReason?: string;
}

/** Design §9.5b/j — export_document format dropdown (keep in sync with EXPORT_FORMATS). */
export const EXPORT_DOCUMENT_FORMAT_CHOICES = EXPORT_FORMATS;

/** Design §9.5g — browser actions for Schedules / tool-arg dropdowns (no apply_form — daemon-internal). */
export const BROWSER_ACTION_CHOICES = [
  "navigate",
  "open",
  "back",
  "forward",
  "reload",
  "snapshot",
  "find",
  "diff",
  "resolve",
  "scroll",
  "act",
  "fill",
  "wait",
  "press",
  "screenshot",
  "screenshot_diff",
  "eval",
  "html",
  "print",
  "downloads",
  "text",
  "stroke",
  "stroke_batch",
  "tabs",
  "focus",
  "close",
  "start",
  "stop",
  "doctor",
  "status",
  "propose_form",
  "propose_handoff",
] as const;

/** Design §7.4 — schedule tool action dropdown. */
export const SCHEDULE_ACTION_CHOICES = [
  "propose",
  "confirm",
  "list",
  "reschedule",
  "enable",
  "remove",
  "rename",
] as const;

/** Design §19.11 — message tool action dropdown. */
export const MESSAGE_ACTION_CHOICES = [
  "send",
  "notify",
  "reply",
  "react",
  "edit",
  "delete",
  "pin",
  "unpin",
] as const;

/** Curated HA domain → services for Schedules / tool-arg dropdowns. */
export const HA_DOMAIN_SERVICE_CHOICES: Record<string, string[]> = {
  light: ["turn_on", "turn_off", "toggle"],
  switch: ["turn_on", "turn_off", "toggle"],
  fan: ["turn_on", "turn_off", "toggle", "set_percentage"],
  lock: ["lock", "unlock"],
  cover: ["open_cover", "close_cover", "stop_cover", "toggle"],
  climate: ["turn_on", "turn_off", "set_temperature", "set_hvac_mode"],
  media_player: ["turn_on", "turn_off", "play_media", "media_play", "media_pause"],
  scene: ["turn_on"],
  script: ["turn_on"],
  input_boolean: ["turn_on", "turn_off", "toggle"],
  valve: ["open_valve", "close_valve", "turn_on", "turn_off"],
  alarm_control_panel: ["alarm_arm_home", "alarm_arm_away", "alarm_disarm"],
};

const BUILTIN_META: Record<
  string,
  {
    summary: string;
    sampleArgs: Record<string, unknown>;
    argChoices?: Record<string, string[]>;
  }
> = {
  read_file: {
    summary: "Read a file under the account sandbox or workspace/…",
    sampleArgs: { path: "documents/example.txt" },
  },
  write_file: {
    summary:
      "Write a UTF-8 file under the account sandbox (prefer documents/ or output/ for Shared files)",
    sampleArgs: { path: "documents/example.txt", content: "hello" },
  },
  edit_file: {
    summary:
      "Surgical edit under the sandbox jail (unique oldString→newString, or startLine/endLine)",
    sampleArgs: {
      path: "documents/example.txt",
      oldString: "hello",
      newString: "hello world",
    },
  },
  apply_patch: {
    summary: "Apply a single-file unified diff under the sandbox jail (Design §19.9)",
    sampleArgs: {
      path: "documents/example.txt",
      patch: "--- a/documents/example.txt\n+++ b/documents/example.txt\n@@ -1 +1 @@\n-hello\n+hello world\n",
    },
  },
  list_dir: {
    summary:
      "List one directory level under the account sandbox or workspace/… (empty path = tops)",
    sampleArgs: { path: "documents" },
  },
  search_files: {
    summary:
      "Find files/dirs by basename glob or substring under sandbox/workspace (capped walk)",
    sampleArgs: { pattern: "*.md", path: "documents", maxDepth: 4 },
  },
  knowledge_search: {
    summary:
      "Search the account knowledge/ Doc KB (section FTS / hybrid) — cite knowledge/… paths",
    sampleArgs: { query: "quiet hours", limit: 8 },
  },
  knowyou_search: {
    summary: "Search KnowYou episodic facts/chunks (related past context)",
    sampleArgs: { query: "favorite drink", limit: 8 },
  },
  web_search: {
    summary:
      "Search the public web (Design §9.5f). Return titles, URLs, and short snippets, then present them clearly to the user. May use Bing/Google/Baidu via browser when API/DDG is unavailable.",
    sampleArgs: { query: "EnvoyHome household agent", count: 5 },
  },
  web_extract: {
    summary:
      "Fetch one https page and return readable Markdown (Design §9.5f.2). Soft-fails on CAPTCHA/non-HTML.",
    sampleArgs: { url: "https://example.com/", maxChars: 8000 },
  },
  web_research: {
    summary:
      "Search then dig top results (Design §9.5f.3). Present the organized brief first, then the link list. Owner must enable Web research in Settings.",
    sampleArgs: { query: "EnvoyHome household agent", digDepth: 3 },
  },
  browser: {
    summary:
      "Control a managed Oasis browser tab — history, snapshot (incl. compact), find with geometry filters, diff/resolve, act/fill/press, screenshot/screenshot_diff, stroke, wait, print/downloads, eval/html diagnostics, propose_form/propose_handoff. See docs/oasis-browser.md — Design §9.5g / §9.5i",
    sampleArgs: { action: "navigate", url: "https://example.com/" },
    argChoices: { action: [...BROWSER_ACTION_CHOICES] },
  },
  schedule: {
    summary:
      "Propose / confirm / list reminders (propose then confirm after user yes — Design §7.4)",
    sampleArgs: {
      action: "propose",
      text: "Remind me tomorrow at 8am to stretch",
      message: "stretch",
    },
    argChoices: { action: [...SCHEDULE_ACTION_CHOICES] },
  },
  export_document: {
    summary:
      "Export Markdown to docx/xlsx/csv/pdf/pptx/md/html/rtf/odt/ods/epub under output/exports/ (Design §9.5b/j/k); pptx layouts/notes/images; optional templateId; engine auto|js|libreoffice|oasis (oasis = VMPrint PDF only)",
    sampleArgs: {
      format: "pptx",
      markdown:
        "# Review\n<!-- slide layout=section -->\n\n## Highlights\n<!-- slide layout=title_bullets -->\n- One\n- Two\n",
      title: "Review",
      engine: "auto",
    },
    argChoices: {
      format: [...EXPORT_DOCUMENT_FORMAT_CHOICES],
      engine: ["auto", "js", "libreoffice", "oasis"],
    },
  },
  extract_document: {
    summary:
      "Extract Office/PDF/text in the sandbox to Markdown under output/extracts/ (Design §9.5c/j); optional startPage/endPage, sheetName, slideIndex",
    sampleArgs: {
      sourcePath: "documents/report.pdf",
      startPage: 1,
      endPage: 2,
    },
  },
  promote_knowledge: {
    summary:
      "Copy jail Markdown into knowledge/ and reindex Doc KB (Design §9.5j)",
    sampleArgs: { sourcePath: "output/extracts/report-abc.md" },
  },
  table_transform: {
    summary:
      "Closed-op table prep (normalize|filter|sort|aggregate|select_columns|dedupe|rename_columns|top_n|head|tail|pipeline|summarize) → output/tables/*.csv (Design §9.5k/P2-R). Prefer core → local SQL (when ready) → Owner MCP.",
    sampleArgs: {
      op: "pipeline",
      steps: [
        { op: "normalize" },
        { op: "filter", column: "Qty", gte: "2" },
        { op: "top_n", column: "Qty", n: 5 },
      ],
      markdown:
        "| Name | Qty |\n|------|-----|\n| apple | $3 |\n| banana | 2 |\n",
    },
    argChoices: { op: [...TABLE_TRANSFORM_OPS] },
  },
  sql_load: {
    summary:
      "Register a jail .csv/.xlsx as a named temp table for sql_query (Design §9.5k/P2-S2). Requires Owner-installed DuckDB.",
    sampleArgs: {
      name: "sales",
      sourcePath: "uploads/sales.csv",
      sheetName: "Sheet1",
    },
  },
  sql_query: {
    summary:
      "Run allow-listed SQL against sql_load tables (or inline tables[]) → output/tables/*.csv (Design §9.5k/P2-S2). No ATTACH/COPY/read_*/remote URLs.",
    sampleArgs: {
      sql: "SELECT region, SUM(CAST(qty AS DOUBLE)) AS total FROM sales GROUP BY 1",
    },
  },
  chart_table: {
    summary:
      "Render bar|line|pie chart PNG under output/charts/ from csv/xlsx/GFM table (Design §9.5k)",
    sampleArgs: {
      chartType: "bar",
      markdown:
        "| Name | Qty |\n|------|-----|\n| apple | 3 |\n| banana | 2 |\n",
    },
    argChoices: { chartType: [...CHART_TYPES] },
  },
  render_diagram: {
    summary:
      "Render closed Mermaid (flowchart|graph|sequenceDiagram|pie|mindmap) → output/diagrams/*.png for pptx embed (Design §9.5k/P2-P)",
    sampleArgs: {
      mermaid: "flowchart LR\n  A[Start] --> B[Done]",
      theme: "default",
    },
    argChoices: {
      theme: ["default", "dark"],
    },
  },
  render_table: {
    summary:
      "Render styled GFM/csv/xlsx table → PNG under output/diagrams/ for pptx embed (Design §9.5k/P2-P)",
    sampleArgs: {
      markdown:
        "| Region | Sales |\n|--------|------:|\n| North | 12 |\n| South | 9 |\n",
      title: "Sales",
      theme: "default",
    },
    argChoices: { theme: ["default", "dark"] },
  },
  message: {
    summary:
      "Send/notify/reply/react to a bound chat target (Design §19.11; channel capabilities apply)",
    sampleArgs: {
      action: "send",
      channel: "telegram",
      channelAccount: "bot",
      peerId: "123",
      text: "Hello",
    },
    argChoices: { action: [...MESSAGE_ACTION_CHOICES] },
  },
  sessions_list: {
    summary: "List recent sessions for this account (capped; Design §19.11)",
    sampleArgs: { limit: 20 },
  },
  sessions_history: {
    summary: "Read a capped transcript window for a same-account session",
    sampleArgs: { sessionId: "…", limit: 40 },
  },
  sessions_status: {
    summary: "Coarse status for a same-account session (open / idle / pending_approval)",
    sampleArgs: { sessionId: "…" },
  },
  sessions_send: {
    summary:
      "Run (default) or inject text into another same-account session; optional waitMs (Design §19.11)",
    sampleArgs: {
      sessionId: "…",
      text: "Follow up on the earlier draft",
      run: true,
      waitMs: 15000,
    },
  },
  view_image: {
    summary:
      "Inspect a jail image or https URL (SSRF-gated; optional vision; Design §19.12 D1)",
    sampleArgs: { path: "uploads/photo.png" },
  },
  image_generate: {
    summary:
      "Generate an image (async jobId by default; wait:true sync; Owner + Privacy; Design §19.12 D2)",
    sampleArgs: { prompt: "a watercolor of a kitchen counter", wait: false },
  },
  skills_list: {
    summary:
      "List verified+enabled skills (id/name/description — no bodies; Design §9.2 progressive disclosure)",
    sampleArgs: {},
  },
  skill_view: {
    summary:
      "Load a skill's SKILL.md or a references/ file under that skill (path-jailed; Design §9.2)",
    sampleArgs: { id: "morning-brief", path: "SKILL.md" },
  },
  skill_propose: {
    summary:
      "Propose skill create/patch/delete as PendingLearn only (Design §9.2 — no silent write)",
    sampleArgs: {
      action: "create",
      id: "morning-brief",
      content: "---\nname: Morning brief\n---\n# Steps\n…",
      summary: "Add morning brief procedure",
    },
  },
  spawn_helper: {
    summary:
      "Single helper (thin wrapper over task; Design §19.13 P2-E)",
    sampleArgs: { prompt: "Summarize the open documents", allowTools: ["read_file", "list_dir"] },
  },
  task: {
    summary:
      "Parallel harness-style sub-agents (tasks[] / objective; caps; Design §19.13 P2-E2)",
    sampleArgs: {
      tasks: [
        { objective: "Summarize doc A" },
        { objective: "Summarize doc B" },
      ],
      allowTools: ["read_file", "list_dir"],
    },
  },
  exec: {
    summary: "Run a shell command (asks / grants apply)",
    sampleArgs: { cmd: "echo hi" },
  },
  http_fetch: {
    summary: "HTTPS GET a public URL (SSRF-guarded)",
    sampleArgs: { url: "https://example.com/" },
  },
};

let smarthomeRegistered = false;

export function ensureSmarthomeToolSpecsRegistered(): void {
  if (smarthomeRegistered) return;
  smarthomeRegistered = true;
  const mapTier = (t: string): RiskTier => {
    if (t === "admin") return "admin";
    if (t === "sensitive") return "sensitive";
    return "read";
  };
  for (const d of [...HA_TOOLS, ...MQTT_TOOLS]) {
    const spec: ToolSpec = {
      name: d.name,
      risk: mapTier(d.baseTier),
      grantable: d.baseTier === "admin" || d.baseTier === "sensitive",
      ...(d.name === "ha_call_service" || d.name === "mqtt_publish"
        ? { attendedAllow: true as const }
        : {}),
    };
    registerToolSpec(spec);
  }
}

export function normalizeWorkflowToolName(name: string): string {
  if (name === "sandbox_write") return "write_file";
  if (name === "sandbox_read") return "read_file";
  return name;
}

/** Ready = enabled + credentials (same gate as Home chat / V-UX-8). Enabled alone is not enough. */
async function channelLooksReady(
  channels: ChannelService,
  id: "homeassistant" | "mqtt",
): Promise<{ ok: boolean; reason?: string }> {
  try {
    if (id === "homeassistant") {
      if (await isHomeAssistantReady(channels)) return { ok: true };
      const st = channels.getChannelStatus(id);
      if (!st.enabled) {
        return { ok: false, reason: "Enable and configure Home Assistant under Connections" };
      }
      return {
        ok: false,
        reason: "Home Assistant needs a Base URL and access token under Connections",
      };
    }
    if (await isMqttReady(channels)) return { ok: true };
    const st = channels.getChannelStatus(id);
    if (!st.enabled) {
      return { ok: false, reason: "Enable and configure MQTT under Connections" };
    }
    return { ok: false, reason: "MQTT needs a Broker URL under Connections" };
  } catch {
    return { ok: false, reason: `${id} channel not available` };
  }
}

function haSampleArgs(name: string): Record<string, unknown> | undefined {
  if (name === "ha_get_state") return { objectId: "homeassistant:light.living_room" };
  if (name === "ha_call_service") {
    return {
      objectId: "homeassistant:light.living_room",
      domain: "light",
      service: "turn_on",
    };
  }
  if (name === "ha_list_entities" || name === "ha_list_services") return {};
  return undefined;
}

function mqttSampleArgs(name: string): Record<string, unknown> | undefined {
  if (name === "mqtt_publish") {
    return { objectId: "mqtt:home/test", payload: "1" };
  }
  if (name === "mqtt_subscribe" || name === "mqtt_read") {
    return { objectId: "mqtt:home/test" };
  }
  return undefined;
}

/** Opaque handle form `channel:sourceId` (Design §5.7.3). */
export function splitObjectId(objectId: string): { channel: string; sourceId: string } {
  const idx = objectId.indexOf(":");
  if (idx <= 0 || idx >= objectId.length - 1) {
    throw Object.assign(
      new Error("envoyhome.bad_params: objectId must be channel:sourceId"),
      { code: "bad_params" },
    );
  }
  return { channel: objectId.slice(0, idx), sourceId: objectId.slice(idx + 1) };
}

/**
 * V-HA-14 — tools take a resolved handle (`objectId`), never a raw entity_id/topic.
 */
export function requireObjectId(
  args: Record<string, unknown>,
  tool: string,
): string {
  const objectId = typeof args.objectId === "string" ? args.objectId.trim() : "";
  if (objectId) return objectId;
  if (args.entity_id != null || args.entityId != null || args.topic != null) {
    throw Object.assign(
      new Error(
        `envoyhome.bad_params: ${tool} requires objectId (resolved handle); raw entity_id/topic refused`,
      ),
      { code: "bad_params" },
    );
  }
  throw Object.assign(new Error(`envoyhome.bad_params: objectId required for ${tool}`), {
    code: "bad_params",
  });
}

function metaExtras(meta: (typeof BUILTIN_META)[string] | undefined): {
  sampleArgs?: Record<string, unknown>;
  argChoices?: Record<string, string[]>;
} {
  return {
    ...(meta?.sampleArgs ? { sampleArgs: meta.sampleArgs } : {}),
    ...(meta?.argChoices ? { argChoices: meta.argChoices } : {}),
  };
}

export async function listWorkflowTools(input: {
  skills: SkillService;
  channels: ChannelService;
  webSearch?: WebSearchService | null;
  browserControl?: BrowserControlService | null;
  /** Design §9.5h — ready Owner MCP tools (`mcp__…`) enter the workflow catalogue. */
  mcpHub?: McpHub | null;
  /** When set with ownerAccountId, elevated-only readiness does not mark available for non-Owners. */
  forAccountId?: string | null;
  ownerAccountId?: string | null;
}): Promise<WorkflowToolInfo[]> {
  ensureSmarthomeToolSpecsRegistered();
  const out: WorkflowToolInfo[] = [];
  const webReady = input.webSearch
    ? await input.webSearch.catalogReadyInfo()
    : {
        ok: false,
        reason: "Web search service not configured",
      };
  const browserPub = input.browserControl
    ? await input.browserControl.getPublicConfig()
    : null;

  for (const spec of Object.values(BUILTIN_TOOLS)) {
    const meta = BUILTIN_META[spec.name];
    if (spec.name === "web_search") {
      out.push({
        name: spec.name,
        risk: spec.risk,
        source: "builtin",
        summary: meta?.summary ?? spec.name,
        ...metaExtras(meta),
        available: webReady.ok,
        ...(webReady.ok ? {} : { unavailableReason: webReady.reason }),
      });
      continue;
    }
    if (spec.name === "web_extract") {
      out.push({
        name: spec.name,
        risk: spec.risk,
        source: "builtin",
        summary: meta?.summary ?? spec.name,
        ...metaExtras(meta),
        // Always catalogue-available when search service exists; Privacy Mode still refuses at run.
        available: !!input.webSearch,
        ...(input.webSearch
          ? {}
          : { unavailableReason: "Web extract not configured" }),
      });
      continue;
    }
    if (spec.name === "web_research") {
      const research = input.webSearch
        ? await input.webSearch.researchReadyInfo()
        : {
            ok: false,
            reason: "Web research not configured",
          };
      out.push({
        name: spec.name,
        risk: spec.risk,
        source: "builtin",
        summary: meta?.summary ?? spec.name,
        ...metaExtras(meta),
        available: research.ok,
        ...(research.ok ? {} : { unavailableReason: research.reason }),
      });
      continue;
    }
    if (spec.name === "browser") {
      const managedReady =
        browserPub?.enabled === true && browserPub.oasisRuntime === "ready";
      const isOwner =
        !!input.forAccountId &&
        !!input.ownerAccountId &&
        input.forAccountId === input.ownerAccountId;
      const elevatedReady =
        browserPub?.elevatedAcknowledged === true &&
        ((browserPub.personalEnabled && browserPub.personalReady) ||
          (browserPub.remoteEnabled && browserPub.remoteReady));
      // Anyone may use managed when Oasis is ready; elevated only for Owner.
      const available = managedReady || (isOwner && elevatedReady === true);
      let unavailableReason: string | undefined;
      if (!available) {
        if (!browserPub?.enabled) {
          unavailableReason =
            browserPub?.unavailableReason ?? "Browser control not configured";
        } else if (!managedReady && elevatedReady && !isOwner) {
          unavailableReason =
            "Elevated browser profiles are Owner-account only; managed Oasis not ready";
        } else {
          unavailableReason =
            browserPub?.unavailableReason ?? "Browser control not ready";
        }
      }
      const browserRow: WorkflowToolInfo = {
        name: spec.name,
        risk: spec.risk,
        source: "builtin",
        summary: meta?.summary ?? spec.name,
        ...metaExtras(meta),
        available,
      };
      if (!available && unavailableReason) browserRow.unavailableReason = unavailableReason;
      out.push(browserRow);
      continue;
    }
    // Design §9.5k / V-OFFICE-42 — sql_* unavailable until DuckDB ready (turn catalogue omits).
    if (spec.name === "sql_load" || spec.name === "sql_query") {
      const ready = isLocalSqlRuntimeReady();
      out.push({
        name: spec.name,
        risk: spec.risk,
        source: "builtin",
        summary: meta?.summary ?? spec.name,
        ...metaExtras(meta),
        available: ready,
        ...(ready
          ? {}
          : {
              unavailableReason:
                "DuckDB not ready — Owner Install under System → Files (or set ENVOYHOME_DUCKDB)",
            }),
      });
      continue;
    }
    out.push({
      name: spec.name,
      risk: spec.risk,
      source: "builtin",
      summary: meta?.summary ?? spec.name,
      ...metaExtras(meta),
      available: true,
    });
  }

  const skills = await input.skills.listSkills();
  for (const s of skills) {
    if (!s.enabled || !s.verified) continue;
    const name = `skill:${s.id}`;
    out.push({
      name,
      risk: "read",
      source: "skill",
      summary: `Verified skill «${s.name}» (returns SKILL.md text)`,
      sampleArgs: {},
      available: true,
    });
  }

  const ha = await channelLooksReady(input.channels, "homeassistant");
  for (const d of HA_TOOLS) {
    const sample = haSampleArgs(d.name);
    const risk: RiskTier =
      d.baseTier === "admin" ? "admin" : d.baseTier === "sensitive" ? "sensitive" : "read";
    const haChoices =
      d.name === "ha_call_service"
        ? {
            argChoices: { domain: Object.keys(HA_DOMAIN_SERVICE_CHOICES) },
            argChoiceGroups: { service: HA_DOMAIN_SERVICE_CHOICES },
            argChoiceDependsOn: { service: "domain" },
          }
        : {};
    out.push({
      name: d.name,
      risk,
      source: "smarthome",
      summary: `Home Assistant · ${d.name}`,
      ...(sample ? { sampleArgs: sample } : {}),
      ...haChoices,
      available: ha.ok,
      ...(ha.ok ? {} : { unavailableReason: ha.reason }),
    });
  }

  const mqtt = await channelLooksReady(input.channels, "mqtt");
  for (const d of MQTT_TOOLS) {
    const sample = mqttSampleArgs(d.name);
    const risk: RiskTier =
      d.baseTier === "admin" ? "admin" : d.baseTier === "sensitive" ? "sensitive" : "read";
    const mqttChoices =
      d.name === "mqtt_publish"
        ? { argChoices: { payload: ["0", "1", "ON", "OFF", "true", "false"] } }
        : {};
    out.push({
      name: d.name,
      risk,
      source: "smarthome",
      summary: `MQTT · ${d.name}`,
      ...(sample ? { sampleArgs: sample } : {}),
      ...mqttChoices,
      available: mqtt.ok,
      ...(mqtt.ok ? {} : { unavailableReason: mqtt.reason }),
    });
  }

  // Design §9.5h — Test-ok + enabled MCP tools (same gate as chat catalogue).
  if (input.mcpHub) {
    const mcpTools = await input.mcpHub.listMcpTools();
    for (const t of mcpTools) {
      const parsed = parseMcpCatalogueToolName(t.name);
      const label = parsed
        ? input.mcpHub.getServerLabel(parsed.serverId) ?? parsed.serverId
        : "mcp";
      const short = parsed?.toolName ?? t.mcpName;
      const desc = typeof t.description === "string" ? t.description.trim() : "";
      out.push({
        name: t.name,
        risk: riskFromAnnotations(t.annotations),
        source: "mcp",
        summary: desc
          ? `MCP · ${label} · ${short} — ${desc.slice(0, 120)}`
          : `MCP · ${label} · ${short}`,
        sampleArgs: {},
        ...(t.inputSchema ? { parameters: t.inputSchema } : {}),
        available: true,
      });
    }
  }

  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Known catalogue names (including unavailable) — used for put validation. */
export async function workflowToolNameSet(input: {
  skills: SkillService;
  channels: ChannelService;
  webSearch?: WebSearchService | null;
  browserControl?: BrowserControlService | null;
  mcpHub?: McpHub | null;
}): Promise<Set<string>> {
  const tools = await listWorkflowTools(input);
  const set = new Set(tools.map((t) => t.name));
  set.add("sandbox_write");
  set.add("sandbox_read");
  return set;
}

export function assertWorkflowToolsKnown(
  def: { steps: Array<{ type: string; name?: string }> },
  known: Set<string>,
): void {
  for (const step of def.steps) {
    if (step.type !== "tool") continue;
    const raw = String(step.name ?? "");
    const name = normalizeWorkflowToolName(raw);
    if (!known.has(name) && !known.has(raw)) {
      throw Object.assign(new Error(`workflow.unknown_tool: ${raw || "(missing name)"}`), {
        code: "bad_params",
      });
    }
  }
}

async function readHaConfig(
  channels: ChannelService,
): Promise<{ baseUrl: string; token: string } | null> {
  try {
    const st = channels.getChannelStatus("homeassistant");
    if (!st.enabled) return null;
    const cfg = await channels.peekChannelConfig("homeassistant");
    const secrets = channels.peekChannelSecrets("homeassistant");
    if (typeof cfg.baseUrl !== "string" || !cfg.baseUrl) return null;
    const token = secrets.accessToken || secrets.token || "";
    if (!token) return null;
    return { baseUrl: cfg.baseUrl, token };
  } catch {
    return null;
  }
}

async function readMqttConfig(
  channels: ChannelService,
): Promise<{ brokerUrl: string; username?: string; password?: string } | null> {
  try {
    const st = channels.getChannelStatus("mqtt");
    if (!st.enabled) return null;
    const cfg = await channels.peekChannelConfig("mqtt");
    const secrets = channels.peekChannelSecrets("mqtt");
    if (typeof cfg.brokerUrl !== "string" || !cfg.brokerUrl) return null;
    const out: { brokerUrl: string; username?: string; password?: string } = {
      brokerUrl: cfg.brokerUrl,
    };
    if (secrets.username) out.username = secrets.username;
    if (secrets.password) out.password = secrets.password;
    return out;
  } catch {
    return null;
  }
}

/**
 * Design §5.7.3 — every object access (reads included) goes through resolve.
 * `objectId` is the opaque handle (`channel:sourceId`); never a bare entity_id/topic.
 */
export async function resolveBoundHandle(
  channels: ChannelService,
  objectId: string,
  accountId: string,
): Promise<ResolvedObjectHandle> {
  const { channel, sourceId } = splitObjectId(objectId);
  const all = await channels.objects.list({});
  // Household: any bound object resolves for any profile (Design 2026-10-16l).
  const bound = all.filter(
    (o) => o.sourceId === sourceId && o.channel === channel && o.bound && o.accountId !== null,
  );
  if (bound.length === 0) {
    throw Object.assign(
      new Error(`envoyhome.object_not_bound: ${objectId} unbound or unknown`),
      { code: "object_not_bound" },
    );
  }
  // Prefer the active channelAccount when several instances share a sourceId;
  // refuse when still ambiguous (wrong object / confused audit).
  let rec = bound[0]!;
  if (bound.length > 1) {
    const activeAccount = channels.loader.getChannelStatus(channel).channelAccount;
    const preferred = bound.filter((o) => o.channelAccount === activeAccount);
    if (preferred.length !== 1) {
      throw Object.assign(
        new Error(
          `envoyhome.object_not_bound: ${objectId} ambiguous across channelAccounts`,
        ),
        { code: "object_not_bound" },
      );
    }
    rec = preferred[0]!;
  }
  void accountId;
  // Narrowed by `o.accountId !== null` above; TS does not carry that through reassignment.
  const boundAccountId = rec.accountId;
  if (!boundAccountId) {
    throw Object.assign(
      new Error(`envoyhome.object_not_bound: ${objectId} unbound or unknown`),
      { code: "object_not_bound" },
    );
  }
  return {
    objectId: `${rec.channel}:${rec.sourceId}`,
    sourceId: rec.sourceId,
    accountId: boundAccountId,
    class: rec.class,
    displayName: rec.displayName,
    neverUnattended: rec.neverUnattended,
    actuationAllowList: [...rec.actuationAllowList],
    indirectionAllowList: [...rec.indirectionAllowList],
  };
}

/** V-P2-PRIV-2 — refuse HA/MQTT actuation when Privacy Mode blocks smart-home egress. */
async function assertPrivacySmartHomeEgress(
  channels: ChannelService,
  accountId: string,
): Promise<void> {
  const store = channels.getPrivacyMode();
  if (!store) return;
  const privacy = await store.get(accountId);
  if (privacy.enabled && privacy.blockSmartHomeEgress) {
    throw new Error("envoyhome.privacy_mode: smart-home egress blocked");
  }
}

/** V-P2-PRIV-1 — refuse cloud-network tools under Privacy Mode. */
async function assertPrivacyCloudAllowed(
  channels: ChannelService,
  accountId: string | undefined,
  label: string,
): Promise<void> {
  if (!accountId) return;
  const store = channels.getPrivacyMode();
  if (!store) return;
  const privacy = await store.get(accountId);
  if (privacy.enabled) {
    throw new Error(`envoyhome.privacy_mode: ${label} blocked`);
  }
}

async function journaledActuate(input: {
  actuations: ActuationService;
  accountId: string;
  handle: ResolvedObjectHandle;
  service: string;
  desiredState: string;
  origin: "attended" | "unattended";
  idempotent: boolean;
  dispatch: () => Promise<void>;
}): Promise<void> {
  const row = await input.actuations.journal.begin({
    accountId: input.accountId,
    objectId: input.handle.objectId,
    desiredState: input.desiredState,
    risk: "admin",
    origin: input.origin,
    idempotent: input.idempotent,
    service: input.service,
  });
  try {
    await input.dispatch();
    await input.actuations.journal.complete(input.accountId, row.actuationId, "confirmed", true);
  } catch (err) {
    await input.actuations.journal
      .complete(input.accountId, row.actuationId, "failed", false)
      .catch(() => undefined);
    throw err;
  }
}

function sanitizeSkillProposeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "");
  return cleaned || "";
}

/** Standing L1/L2 facts for Knowledge-RAG §6 tool-path contradiction filter. */
async function loadStandingFacts(
  memory: MemoryFacade,
  accountId: string,
): Promise<{ profileFacts: Record<string, string>; memoryMd: string }> {
  const profileFacts: Record<string, string> = {};
  try {
    const { profile } = await memory.getProfile(accountId);
    for (const [k, fact] of Object.entries(profile.facts ?? {})) {
      const v = fact?.value;
      if (typeof v === "string") profileFacts[k] = v;
      else if (typeof v === "number" || typeof v === "boolean") profileFacts[k] = String(v);
      else if (Array.isArray(v)) profileFacts[k] = v.join(", ");
    }
  } catch {
    /* optional */
  }
  let memoryMd = "";
  try {
    const listed = await memory.listMemory(accountId, { includeContent: true });
    const note = listed.notes.find((n) => n.path === "MEMORY.md");
    memoryMd = typeof note?.content === "string" ? note.content : "";
  } catch {
    memoryMd = "";
  }
  return { profileFacts, memoryMd };
}

/**
 * Design §9.2 (`2026-10-22b`) — enqueue skill create/patch/delete as PendingLearn only.
 */
async function runSkillPropose(input: {
  args: Record<string, unknown>;
  accountId?: string;
  memory?: MemoryFacade | null;
  memoryTrust?: "owner" | "agent" | "untrusted";
  turnId?: string;
}): Promise<string> {
  if (!input.memory) {
    throw new Error("envoyhome.tool_unavailable: memory not configured for skill_propose");
  }
  if (!input.accountId) {
    throw new Error("envoyhome.bad_params: accountId required for skill_propose");
  }
  const actionRaw = typeof input.args.action === "string" ? input.args.action.trim() : "";
  if (actionRaw !== "create" && actionRaw !== "patch" && actionRaw !== "delete") {
    throw new Error(
      "envoyhome.bad_params: skill_propose action must be create|patch|delete",
    );
  }
  const idRaw = typeof input.args.id === "string" ? input.args.id.trim() : "";
  const id = sanitizeSkillProposeId(idRaw);
  if (!id) {
    throw new Error("envoyhome.bad_params: skill_propose requires id");
  }
  const content =
    typeof input.args.content === "string" ? input.args.content : "";
  if ((actionRaw === "create" || actionRaw === "patch") && !content.trim()) {
    throw new Error(
      `envoyhome.bad_params: skill_propose ${actionRaw} requires non-empty content`,
    );
  }
  const kind =
    actionRaw === "create"
      ? ("skill_create" as const)
      : actionRaw === "patch"
        ? ("skill_patch" as const)
        : ("skill_delete" as const);
  const summary =
    typeof input.args.summary === "string" && input.args.summary.trim()
      ? input.args.summary.trim().slice(0, 200)
      : `${actionRaw} skill ${id}`;
  const trust = input.memoryTrust ?? "agent";
  try {
    const result = await input.memory.proposeLearn(input.accountId, {
      kind,
      targetPath: `skills/${id}.md`,
      payload: actionRaw === "delete" ? "" : content,
      summary,
      trust,
      ...(input.turnId !== undefined ? { sourceTurnId: input.turnId } : {}),
    });
    return JSON.stringify({
      ok: true,
      learnId: result.learn.id,
      coalesced: result.coalesced,
      kind,
      id,
      applied: false,
      note: "PendingLearn queued; SKILL.md unchanged until home.acceptLearn + home.verifySkill",
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/learn_rejected_full|queue_full/i.test(msg)) {
      throw new Error("envoyhome.learn_rejected_full: pending learn queue is full");
    }
    throw err;
  }
}

/**
 * Run export_document / skill: / ha_* / mqtt_* after ApprovalSink has already allowed the call.
 * Actuation still goes through resolveObject + safety + journal (Design §5.7.3 / §5.7.7).
 */
export async function runExtendedWorkflowTool(input: {
  tool: string;
  args: Record<string, unknown>;
  skills: SkillService;
  channels: ChannelService;
  paths: HomePaths;
  /** Required for ha_* / mqtt_* object resolve + journal. */
  accountId?: string;
  origin?: "attended" | "unattended";
  actuations?: ActuationService;
  /** Design §4.2.1 — optional host workspace for `workspace/…` tool paths. */
  workspaceRoot?: string | null;
  workspaceMode?: WorkspaceMode | null;
  workspaceMounts?: Array<{ id: string; hostPath: string; mode: WorkspaceMode }> | null;
  /** Design §9.5f. */
  webSearch?: WebSearchService | null;
  /** Design §9.5g. */
  browserControl?: BrowserControlService | null;
  /** Design §9.5h — catalogue validation when schedule confirm carries a tool payload. */
  mcpHub?: McpHub | null;
  /** Design §7.4 V-CRON-9. */
  schedules?: ScheduleService | null;
  /** For schedule confirm workflow existence. */
  workflows?: WorkflowStore | null;
  /** Design §7.4 / 2026-10-19m — ephemeral thin-client context for NL WHEN. */
  clientContext?: import("./client-context.js").ClientTurnContext;
  /** Chat session for schedule proposal cards. */
  sessionId?: string;
  /**
   * When schedule propose/reschedule returns ambiguous candidates — emit a
   * choice card (and leave structured JSON for the model).
   */
  onScheduleCandidates?: (info: {
    candidates: string[];
    detail: string;
    reason: string;
  }) => void;
  /** Design §9.5g.1 — Owner seat for elevated profiles. */
  ownerAccountId?: string | null;
  /** Design §9.5f.1 — mid-tool ask for browser SERP (primary or fallback). */
  authorizeBrowserFallback?: (detail: {
    engines: Array<"bing" | "google" | "baidu">;
    mode: "primary" | "fallback";
  }) => Promise<boolean>;
  /** Design §19.11 — session tools. */
  sessions?: import("./sessions.js").SessionStore | null;
  /** Design §19.11 — tool policy for message fail-closed. */
  toolPolicy?: "standard" | "restricted";
  /** Design §19.13 — current helper nesting depth. */
  helperDepth?: number;
  /** Phase C — parent turn harness Oasis pack (task default allow-list). */
  harnessBrowserPack?: boolean;
  /** Design §19.13 — legacy/test complete hook (text-only child). */
  spawnHelperComplete?: (prompt: string, allowTools: string[]) => Promise<string>;
  /** Design §19.13 P2-E2 — LocalMeshSubmitter child runner. */
  runMeshChild?: (opts: {
    objective: string;
    allowTools: string[];
    signal?: AbortSignal;
  }) => Promise<import("@envoymesh/envoy-harness").SubagentResult>;
  /** Optional abort for task parallel pool. */
  abortSignal?: AbortSignal;
  /** Design §19.12 D1 — optional vision describe for view_image. */
  visionDescribe?: (meta: {
    path: string;
    mimeType: string;
    bytesBase64: string;
  }) => Promise<string | null>;
  /** Design §19.12 D2 — Owner media-generate gate. */
  mediaGenerate?: import("./media-generate-store.js").MediaGenerateStore | null;
  /** Design §19.12 D2 — optional generate provider hook. */
  imageGenerateImpl?: (
    prompt: string,
  ) => Promise<{ bytes: Buffer; mimeType: string; ext: string }>;
  /** Design §19.12 D2 — async enqueue (default path when wait≠true). */
  enqueueImageGenerate?: (prompt: string) => Promise<{ jobId: string }>;
  /** Design §19.11 — sessions_send run+wait wake. */
  sessionsSendWake?: (opts: {
    sessionId: string;
    text: string;
    waitMs: number;
    fromSessionId?: string | null;
  }) => Promise<{ turnId: string; reply?: string; timedOut?: boolean }>;
  /**
   * Design §9.2 (`2026-10-22b`) — skill_propose → PendingLearn.
   * Required when tool === skill_propose.
   */
  memory?: MemoryFacade | null;
  /** Provenance trust for skill_propose (default agent). */
  memoryTrust?: "owner" | "agent" | "untrusted";
  /** sourceTurnId for skill_propose PendingLearn. */
  turnId?: string;
  /** SSRF-safe fetch for view_image https (same as http_fetch). */
  httpFetchImpl?: typeof fetch;
  /** Knowledge-RAG — Doc KB + KnowYou. */
  knowledge?: import("./knowledge-service.js").KnowledgeService | null;
}): Promise<string> {
  ensureSmarthomeToolSpecsRegistered();
  const tool = normalizeWorkflowToolName(input.tool);
  const origin = input.origin ?? "attended";

  if (tool === "knowledge_search") {
    if (!input.knowledge || !input.accountId) {
      throw new Error("envoyhome.tool_unavailable: knowledge_search");
    }
    const query = typeof input.args.query === "string" ? input.args.query.trim() : "";
    if (!query) throw new Error("envoyhome.bad_params: query required");
    const limit =
      typeof input.args.limit === "number" && input.args.limit > 0
        ? Math.min(50, Math.floor(input.args.limit))
        : 8;
    let { hits } = await input.knowledge.searchKnowledge(input.accountId, query, { limit });
    // Knowledge-RAG §6 — tool retrieve also filters detectable L1/L2 contradictions.
    if (input.memory) {
      try {
        const standing = await loadStandingFacts(input.memory, input.accountId);
        hits = filterKnowledgeAgainstStanding(hits, standing.profileFacts, standing.memoryMd);
      } catch {
        /* standing optional */
      }
    }
    return JSON.stringify({ hits });
  }
  if (tool === "knowyou_search") {
    if (!input.knowledge || !input.accountId) {
      throw new Error("envoyhome.tool_unavailable: knowyou_search");
    }
    const query = typeof input.args.query === "string" ? input.args.query.trim() : "";
    if (!query) throw new Error("envoyhome.bad_params: query required");
    const limit =
      typeof input.args.limit === "number" && input.args.limit > 0
        ? Math.min(50, Math.floor(input.args.limit))
        : 8;
    let { hits } = await input.knowledge.searchKnowYou(input.accountId, query, {
      limit,
      touch: false,
    });
    if (input.memory) {
      try {
        const standing = await loadStandingFacts(input.memory, input.accountId);
        hits = filterEpisodicAgainstStanding(hits, standing.profileFacts, standing.memoryMd);
      } catch {
        /* standing optional */
      }
    }
    // Touch only post-filter hits so contradicted episodic rows are not reinforced (V-KY-8).
    if (hits.length > 0) {
      await input.knowledge.touchKnowYouHits(
        input.accountId,
        hits.map((h) => h.id),
      );
    }
    return JSON.stringify({ hits });
  }

  if (tool === "export_document") {
    return runExportDocumentTool(input);
  }
  if (tool === "extract_document") {
    return runExtractDocumentTool(input);
  }
  if (tool === "promote_knowledge") {
    return runPromoteKnowledgeTool(input);
  }
  if (tool === "table_transform") {
    return runTableTransformTool(input);
  }
  if (tool === "sql_load") {
    return runSqlLoadTool(input);
  }
  if (tool === "sql_query") {
    return runSqlQueryTool(input);
  }
  if (tool === "chart_table") {
    return runChartTableTool(input);
  }
  if (tool === "render_diagram") {
    return runRenderDiagramTool(input);
  }
  if (tool === "render_table") {
    return runRenderTableTool(input);
  }
  if (
    tool === "message" ||
    tool === "sessions_list" ||
    tool === "sessions_history" ||
    tool === "sessions_status" ||
    tool === "sessions_send" ||
    tool === "view_image" ||
    tool === "image_generate" ||
    tool === "spawn_helper" ||
    tool === "task"
  ) {
    return runPhase2Tool(input, tool, origin);
  }
  if (tool === "schedule") {
    return runScheduleTool({
      args: input.args,
      skills: input.skills,
      channels: input.channels,
      ...(input.accountId !== undefined ? { accountId: input.accountId } : {}),
      ...(input.schedules !== undefined ? { schedules: input.schedules } : {}),
      ...(input.workflows !== undefined ? { workflows: input.workflows } : {}),
      ...(input.clientContext !== undefined ? { clientContext: input.clientContext } : {}),
      ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
      ...(input.sessions !== undefined ? { sessions: input.sessions } : {}),
      ...(input.webSearch !== undefined ? { webSearch: input.webSearch } : {}),
      ...(input.browserControl !== undefined
        ? { browserControl: input.browserControl }
        : {}),
      ...(input.mcpHub !== undefined ? { mcpHub: input.mcpHub } : {}),
      ...(input.onScheduleCandidates
        ? { onScheduleCandidates: input.onScheduleCandidates }
        : {}),
    });
  }
  if (tool === "web_search") {
    await assertPrivacyCloudAllowed(input.channels, input.accountId, "web_search");
    if (!input.webSearch) {
      throw new Error("envoyhome.tool_unavailable: web search not configured");
    }
    return input.webSearch.runSearch(input.args, {
      origin,
      ...(input.clientContext?.locale
        ? { locale: input.clientContext.locale }
        : {}),
      ...(input.authorizeBrowserFallback
        ? { authorizeBrowserFallback: input.authorizeBrowserFallback }
        : {}),
    });
  }
  if (tool === "web_extract") {
    await assertPrivacyCloudAllowed(input.channels, input.accountId, "web_extract");
    const { runWebExtract } = await import("./web-extract.js");
    const backend = input.webSearch
      ? await input.webSearch.resolveExtractBackendEffective()
      : "fetch";
    return runWebExtract(input.args, { backend });
  }
  if (tool === "web_research") {
    await assertPrivacyCloudAllowed(input.channels, input.accountId, "web_research");
    if (!input.webSearch) {
      throw new Error("envoyhome.tool_unavailable: web research not configured");
    }
    return input.webSearch.runResearch(input.args, {
      origin,
      ...(input.clientContext?.locale
        ? { locale: input.clientContext.locale }
        : {}),
      ...(input.authorizeBrowserFallback
        ? { authorizeBrowserFallback: input.authorizeBrowserFallback }
        : {}),
    });
  }
  if (tool === "browser") {
    if (!input.accountId) {
      throw new Error("envoyhome.bad_params: accountId required for browser");
    }
    await assertPrivacyCloudAllowed(input.channels, input.accountId, "browser");
    if (!input.browserControl) {
      throw new Error("envoyhome.tool_unavailable: browser control not configured");
    }
    // Design §9.5g.3 — apply_form is never agent-callable (secrets one-shot via form card).
    if (input.args.action === "apply_form") {
      throw new Error(
        "envoyhome.bad_params: apply_form is daemon-internal — use propose_form + form card",
      );
    }
    return input.browserControl.runTool(input.args, {
      accountId: input.accountId,
      origin,
      ownerAccountId: input.ownerAccountId ?? null,
    });
  }

  // Design §9.2 (`2026-10-22a` / `2026-10-22b`) — progressive disclosure + propose.
  if (tool === "skills_list") {
    const catalog = await input.skills.listVerifiedCatalog();
    return JSON.stringify({ skills: catalog, count: catalog.length });
  }
  if (tool === "skill_view") {
    const id = typeof input.args.id === "string" ? input.args.id.trim() : "";
    if (!id) {
      throw new Error("envoyhome.bad_params: skill_view requires id");
    }
    const path =
      typeof input.args.path === "string" && input.args.path.trim()
        ? input.args.path.trim()
        : typeof input.args.file === "string" && input.args.file.trim()
          ? input.args.file.trim()
          : "SKILL.md";
    return await input.skills.readSkillResource(id, path);
  }
  if (tool === "skill_propose") {
    return await runSkillPropose(input);
  }
  if (tool.startsWith("skill:")) {
    const id = tool.slice("skill:".length);
    return await input.skills.readSkillResource(id, "SKILL.md");
  }

  if (tool.startsWith("ha_")) {
    const haOk = await channelLooksReady(input.channels, "homeassistant");
    if (!haOk.ok) {
      throw new Error(`envoyhome.tool_unavailable: ${haOk.reason}`);
    }
    const cfg = await readHaConfig(input.channels);
    if (!cfg) {
      throw new Error(
        "envoyhome.tool_unavailable: Home Assistant channel needs baseUrl + accessToken",
      );
    }
    const client = createHaClient(cfg);
    if (tool === "ha_list_entities") {
      return JSON.stringify(await client.listEntities());
    }
    if (tool === "ha_list_services") {
      return JSON.stringify(await client.listServices());
    }
    if (tool === "ha_get_state") {
      if (!input.accountId) {
        throw new Error("envoyhome.bad_params: accountId required for ha_get_state");
      }
      const objectId = requireObjectId(input.args, tool);
      const handle = await resolveBoundHandle(input.channels, objectId, input.accountId);
      return JSON.stringify((await client.getState(handle.sourceId)) ?? null);
    }
    if (tool === "ha_call_service") {
      const domain = String(input.args.domain ?? "");
      const service = String(input.args.service ?? "");
      if (!domain || !service) throw new Error("domain and service required");
      if (!input.accountId || !input.actuations) {
        throw new Error(
          "envoyhome.bad_params: accountId + actuations required for ha_call_service",
        );
      }
      await assertPrivacySmartHomeEgress(input.channels, input.accountId);
      const objectId = requireObjectId(input.args, tool);
      const handle = await resolveBoundHandle(input.channels, objectId, input.accountId);
      // ApprovalSink already claimed a grant for unattended before dispatch.
      assertActuationAllowed({
        handle,
        domain,
        service,
        origin,
        hasGrant: origin === "unattended",
      });
      const data: Record<string, unknown> = { ...input.args };
      delete data.domain;
      delete data.service;
      delete data.objectId;
      data.entity_id = handle.sourceId;
      await journaledActuate({
        actuations: input.actuations,
        accountId: input.accountId,
        handle,
        service: `${domain}.${service}`,
        desiredState: JSON.stringify({
          domain,
          service,
          objectId: handle.objectId,
        }),
        origin,
        idempotent: !service.endsWith("toggle"),
        dispatch: () => client.callService(domain, service, data),
      });
      return "ok";
    }
    throw new Error(`envoyhome.tool_unavailable: unsupported HA tool ${tool}`);
  }

  if (tool.startsWith("mqtt_")) {
    const mqttOk = await channelLooksReady(input.channels, "mqtt");
    if (!mqttOk.ok) {
      throw new Error(`envoyhome.tool_unavailable: ${mqttOk.reason}`);
    }
    const cfg = await readMqttConfig(input.channels);
    if (!cfg) {
      throw new Error("envoyhome.tool_unavailable: MQTT channel needs brokerUrl");
    }
    const client = createMqttClient(cfg);
    try {
      if (tool === "mqtt_subscribe") {
        if (!input.accountId) {
          throw new Error("envoyhome.bad_params: accountId required for mqtt_subscribe");
        }
        const objectId = requireObjectId(input.args, tool);
        const handle = await resolveBoundHandle(input.channels, objectId, input.accountId);
        await client.subscribe(handle.sourceId);
        return "ok";
      }
      if (tool === "mqtt_read") {
        if (!input.accountId) {
          throw new Error("envoyhome.bad_params: accountId required for mqtt_read");
        }
        const objectId = requireObjectId(input.args, tool);
        const handle = await resolveBoundHandle(input.channels, objectId, input.accountId);
        const row = await client.read(handle.sourceId);
        return JSON.stringify(row ?? null);
      }
      if (tool === "mqtt_publish") {
        const payload = String(input.args.payload ?? "");
        if (!input.accountId || !input.actuations) {
          throw new Error(
            "envoyhome.bad_params: accountId + actuations required for mqtt_publish",
          );
        }
        await assertPrivacySmartHomeEgress(input.channels, input.accountId);
        const objectId = requireObjectId(input.args, tool);
        const handle = await resolveBoundHandle(input.channels, objectId, input.accountId);
        const topic = handle.sourceId;
        const mqttTopicAllowed = handle.actuationAllowList.includes(topic);
        // ApprovalSink already claimed a grant for unattended before dispatch.
        assertActuationAllowed({
          handle,
          domain: "mqtt",
          service: "publish",
          origin,
          hasGrant: origin === "unattended",
          mqttTopicAllowed,
        });
        await journaledActuate({
          actuations: input.actuations,
          accountId: input.accountId,
          handle,
          service: "mqtt_publish",
          desiredState: JSON.stringify({ objectId: handle.objectId, payload }),
          origin,
          idempotent: true,
          dispatch: () => client.publish(topic, payload),
        });
        return "ok";
      }
      throw new Error(`envoyhome.tool_unavailable: unsupported MQTT tool ${tool}`);
    } finally {
      await client.close().catch(() => undefined);
    }
  }

  throw new Error(`envoyhome.bad_params: unknown tool ${tool}`);
}

/** Design §9.5b/j — Markdown → office-ish under output/exports/. */
async function runExportDocumentTool(input: {
  args: Record<string, unknown>;
  paths: HomePaths;
  accountId?: string;
  workspaceRoot?: string | null;
  workspaceMode?: WorkspaceMode | null;
  workspaceMounts?: Array<{ id: string; hostPath: string; mode: WorkspaceMode }> | null;
}): Promise<string> {
  if (!input.accountId) {
    throw new Error("envoyhome.bad_params: accountId required for export_document");
  }
  const formatRaw = input.args.format;
  if (!isExportFormat(formatRaw)) {
    throw new Error(
      "envoyhome.bad_params: format must be one of docx, xlsx, csv, pdf, pptx, md, html, rtf, odt, ods, epub",
    );
  }
  const title =
    typeof input.args.title === "string" && input.args.title.trim()
      ? input.args.title.trim()
      : undefined;

  let markdown = "";
  if (typeof input.args.markdown === "string" && input.args.markdown.length > 0) {
    markdown = input.args.markdown;
  } else if (typeof input.args.sourcePath === "string" && input.args.sourcePath.trim()) {
    const src = input.args.sourcePath.trim().replace(/\\/g, "/");
    const ext = extname(src).toLowerCase();
    if (ext !== ".md" && ext !== ".markdown" && ext !== ".txt") {
      throw new Error(
        "envoyhome.bad_params: sourcePath must be a .md / .markdown / .txt file",
      );
    }
    const resolved = resolveSandboxPath(
      toolPathOpts(input.paths, input.accountId, input, false, src),
    );
    markdown = await readFile(resolved.absolute, "utf8");
  } else {
    throw new Error(
      "envoyhome.bad_params: export_document requires markdown or sourcePath",
    );
  }

  const uri =
    typeof input.args.path === "string" && input.args.path.trim()
      ? assertExportOutputPath(input.args.path.trim())
      : defaultExportUri(formatRaw, title);

  // Ensure extension matches format.
  const expectedExt = `.${formatRaw}`;
  if (!uri.toLowerCase().endsWith(expectedExt)) {
    throw new Error(
      `envoyhome.bad_params: path must end with ${expectedExt}`,
    );
  }

  if (
    input.args.engine !== undefined &&
    !isExportEnginePreference(input.args.engine)
  ) {
    throw new Error(
      'envoyhome.bad_params: engine must be "auto", "js", "libreoffice", or "oasis"',
    );
  }
  const enginePref = resolveExportEnginePreference(input.args.engine);
  let pdfOptions: import("@oasiswww/browser").PdfExportOptions | undefined;
  if (input.args.pdfOptions !== undefined) {
    if (!input.args.pdfOptions || typeof input.args.pdfOptions !== "object" || Array.isArray(input.args.pdfOptions)) {
      throw new Error("envoyhome.bad_params: pdfOptions must be an object");
    }
    pdfOptions = input.args.pdfOptions as import("@oasiswww/browser").PdfExportOptions;
  }

  // §9.5k Owner template packs
  let theme: OfficeTheme | undefined;
  let templateNote: string | undefined;
  let masterNote: string | undefined;
  const templateId =
    typeof input.args.templateId === "string" && input.args.templateId.trim()
      ? input.args.templateId.trim().replace(/[^a-zA-Z0-9_-]/g, "")
      : undefined;
  if (templateId) {
    const accountDir = join(
      input.paths.accountOfficeTemplatesDir(input.accountId),
      templateId,
    );
    const householdDir = join(input.paths.officeTemplatesDir, templateId);
    theme =
      (await loadOfficeThemeFromDir(accountDir)) ??
      (await loadOfficeThemeFromDir(householdDir)) ??
      undefined;
    if (!theme) {
      templateNote = `templateId "${templateId}" not found; using default theme`;
      theme = resolveOfficeTheme({ id: "default" });
    } else {
      templateNote = `templateId "${templateId}" applied`;
      masterNote =
        (await detectMasterPptxNote(accountDir)) ??
        (await detectMasterPptxNote(householdDir));
    }
  } else if (input.args.theme && typeof input.args.theme === "object") {
    // Preset ids (`default` | `dark`) must pick up full color/font floors (P2-O).
    const raw = input.args.theme as OfficeTheme;
    theme = resolveOfficeTheme({
      ...raw,
      id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : "custom",
    });
  } else if (
    typeof input.args.theme === "string" &&
    (input.args.theme === "default" || input.args.theme === "dark")
  ) {
    theme = resolveOfficeTheme({ id: input.args.theme });
  }

  const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
  const looksLikeImage = (buf: Buffer): boolean => {
    if (buf.length < 12) return false;
    // PNG
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return true;
    }
    // JPEG
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
    // GIF
    if (buf.subarray(0, 6).toString("ascii") === "GIF87a" ||
        buf.subarray(0, 6).toString("ascii") === "GIF89a") {
      return true;
    }
    // WEBP (RIFF....WEBP)
    if (
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
      return true;
    }
    return false;
  };
  const resolveImage = async (relPath: string): Promise<Buffer | null> => {
    const cleaned = relPath.replace(/\\/g, "/").replace(/^\.\/+/, "");
    if (
      cleaned.includes("..") ||
      cleaned.startsWith("/") ||
      /^[A-Za-z]:[\\/]/.test(cleaned)
    ) {
      return null;
    }
    const ext = extname(cleaned).toLowerCase();
    if (!IMAGE_EXT.has(ext)) return null;
    try {
      const resolved = resolveSandboxPath(
        toolPathOpts(input.paths, input.accountId!, input, false, cleaned),
      );
      const buf = await readFile(resolved.absolute);
      if (buf.length > 2 * 1024 * 1024) return null;
      if (!looksLikeImage(buf)) return null;
      return buf;
    } catch {
      return null;
    }
  };

  const exported = await exportDocument(formatRaw, markdown, {
    ...(title ? { title } : {}),
    engine: enginePref,
    ...(pdfOptions ? { pdfOptions } : {}),
    ...(theme ? { theme } : {}),
    ...(formatRaw === "pptx" || (formatRaw === "pdf" && enginePref === "oasis") ? { resolveImage } : {}),
    ...(templateId ? { templateId } : {}),
    ...(templateNote ? { templateNote } : {}),
    ...(masterNote ? { masterNote } : {}),
  });
  const buf = exported.buffer;
  const out = resolveSandboxPath(
    toolPathOpts(input.paths, input.accountId, input, true, uri),
  );
  await mkdir(dirname(out.absolute), { recursive: true });
  await writeFile(out.absolute, buf);

  const quality = exported.engine === "libreoffice" || exported.engine === "oasis" ? "print" : "structure";
  const result: Record<string, unknown> = {
    uri,
    bytes: buf.length,
    mimeType: exportMimeType(formatRaw),
    format: formatRaw,
    engine: exported.engine,
    quality,
  };
  if (
    formatRaw === "pptx" &&
    enginePref === "libreoffice" &&
    markdownNeedsJsPptx(markdown)
  ) {
    result.qualityNote =
      "Forced libreoffice may flatten slide layouts and drop jail images; prefer engine auto/js for deck fidelity";
  }
  if (exported.pptxNotes) {
    if (exported.pptxNotes.unknownLayouts.length) {
      result.layoutNotes = `unknown layouts soft-defaulted: ${exported.pptxNotes.unknownLayouts.join(", ")}`;
    }
    if (exported.pptxNotes.imageCount || exported.pptxNotes.imageSkipped.length) {
      result.imageCount = exported.pptxNotes.imageCount;
      if (exported.pptxNotes.imageSkipped.length) {
        result.imageSkipped = exported.pptxNotes.imageSkipped;
      }
    }
    if (exported.pptxNotes.templateNote) {
      result.templateNote = exported.pptxNotes.templateNote;
    }
    if (exported.pptxNotes.masterNote) {
      result.masterNote = exported.pptxNotes.masterNote;
    }
    if (exported.pptxNotes.speakerNotesCount) {
      result.speakerNotesCount = exported.pptxNotes.speakerNotesCount;
    }
  } else if (templateNote) {
    result.templateNote = templateNote;
  }
  // At-need guidance when structure-only (Design §9.5b / V-OFFICE-11).
  if (quality === "structure" && formatRaw !== "md") {
    const { getDocumentExportStatus } = await import("./document-export-lo.js");
    const st = await getDocumentExportStatus();
    if (
      st.libreOfficeRuntime === "missing" ||
      st.libreOfficeRuntime === "failed" ||
      st.libreOfficeRuntime === "downloading"
    ) {
      result.installHint = st.libreOfficeInstallHint;
      result.qualityNote =
        st.whyText ||
        "Structure fidelity only — install LibreOffice on the home computer (Settings → System → Files) for print-quality exports";
    }
  }

  return JSON.stringify(result);
}

async function loadTableFromToolArgs(input: {
  args: Record<string, unknown>;
  paths: HomePaths;
  accountId: string;
  workspaceRoot?: string | null;
  workspaceMode?: WorkspaceMode | null;
  workspaceMounts?: Array<{ id: string; hostPath: string; mode: WorkspaceMode }> | null;
}): Promise<TableData> {
  if (typeof input.args.markdown === "string" && input.args.markdown.trim()) {
    return parseGfmTable(input.args.markdown);
  }
  if (typeof input.args.sourcePath === "string" && input.args.sourcePath.trim()) {
    const src = input.args.sourcePath.trim().replace(/\\/g, "/");
    const ext = extname(src).toLowerCase();
    const resolved = resolveSandboxPath(
      toolPathOpts(input.paths, input.accountId, input, false, src),
    );
    if (ext === ".csv") {
      const text = await readFile(resolved.absolute, "utf8");
      return parseCsvText(text);
    }
    if (ext === ".xlsx") {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(resolved.absolute);
      const sheetName =
        typeof input.args.sheetName === "string" && input.args.sheetName.trim()
          ? input.args.sheetName.trim()
          : undefined;
      const sheet = sheetName
        ? wb.getWorksheet(sheetName)
        : wb.worksheets[0];
      if (!sheet) {
        throw new Error("envoyhome.bad_params: worksheet not found");
      }
      const headers: string[] = [];
      const rows: string[][] = [];
      sheet.eachRow((row, rowNumber) => {
        const vals = (row.values as unknown[])
          .slice(1)
          .map((v) => (v == null ? "" : String(v)));
        if (rowNumber === 1) headers.push(...vals);
        else rows.push(vals);
      });
      const table = { headers, rows };
      assertTableCaps(table);
      return table;
    }
    throw new Error(
      "envoyhome.bad_params: sourcePath must be .csv or .xlsx (or pass markdown table)",
    );
  }
  throw new Error(
    "envoyhome.bad_params: table tool requires markdown or sourcePath",
  );
}

function withTimeout<T>(ms: number, work: () => Promise<T>, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`envoyhome.timeout: ${label} exceeded ${ms}ms`));
    }, ms);
    work()
      .then((v) => {
        clearTimeout(timer);
        resolve(v);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

/** Parse closed-op table_transform args (Design §9.5k / P2-R). */
function parseTableTransformArgs(
  raw: Record<string, unknown>,
  allowPipeline = true,
): TableTransformArgs {
  if (!isTableTransformOp(raw.op)) {
    throw new Error(
      `envoyhome.bad_params: op must be one of ${TABLE_TRANSFORM_OPS.join(", ")}`,
    );
  }
  if (raw.op === "pipeline" && !allowPipeline) {
    throw new Error("envoyhome.bad_params: nested pipeline refused");
  }
  const columns = Array.isArray(raw.columns)
    ? raw.columns.filter((c): c is string => typeof c === "string")
    : undefined;
  const values = Array.isArray(raw.values)
    ? raw.values.filter((c): c is string => typeof c === "string")
    : undefined;
  const aggRaw = raw.agg;
  const agg =
    aggRaw === "sum" ||
    aggRaw === "avg" ||
    aggRaw === "count" ||
    aggRaw === "min" ||
    aggRaw === "max"
      ? aggRaw
      : undefined;
  let rename: Record<string, string> | undefined;
  if (raw.rename && typeof raw.rename === "object" && !Array.isArray(raw.rename)) {
    rename = {};
    for (const [k, v] of Object.entries(raw.rename as Record<string, unknown>)) {
      if (typeof v === "string") rename[k] = v;
    }
  }
  let steps: TableTransformArgs[] | undefined;
  if (raw.op === "pipeline") {
    if (!Array.isArray(raw.steps)) {
      throw new Error("envoyhome.bad_params: pipeline requires steps[]");
    }
    steps = raw.steps.map((s, i) => {
      if (!s || typeof s !== "object" || Array.isArray(s)) {
        throw new Error(`envoyhome.bad_params: pipeline step ${i} invalid`);
      }
      const step = s as Record<string, unknown>;
      if (!isTableTransformStepOp(step.op)) {
        throw new Error(
          `envoyhome.bad_params: pipeline step ${i} op invalid or nested pipeline`,
        );
      }
      return parseTableTransformArgs(step, false);
    });
  }
  const n =
    typeof raw.n === "number" && Number.isFinite(raw.n) ? raw.n : undefined;
  const out: TableTransformArgs = { op: raw.op };
  if (typeof raw.column === "string") out.column = raw.column;
  if (typeof raw.equals === "string") out.equals = raw.equals;
  if (typeof raw.notEquals === "string") out.notEquals = raw.notEquals;
  if (typeof raw.contains === "string") out.contains = raw.contains;
  if (typeof raw.gt === "string") out.gt = raw.gt;
  if (typeof raw.gte === "string") out.gte = raw.gte;
  if (typeof raw.lt === "string") out.lt = raw.lt;
  if (typeof raw.lte === "string") out.lte = raw.lte;
  if (values) out.values = values;
  if (typeof raw.isEmpty === "boolean") out.isEmpty = raw.isEmpty;
  if (typeof raw.ascending === "boolean") out.ascending = raw.ascending;
  if (agg) out.agg = agg;
  if (typeof raw.groupBy === "string") out.groupBy = raw.groupBy;
  if (columns) out.columns = columns;
  if (rename) out.rename = rename;
  if (n !== undefined) out.n = n;
  if (steps) out.steps = steps;
  return out;
}

/** Design §9.5k — closed-op table transform. */
async function runTableTransformTool(input: {
  args: Record<string, unknown>;
  paths: HomePaths;
  accountId?: string;
  workspaceRoot?: string | null;
  workspaceMode?: WorkspaceMode | null;
  workspaceMounts?: Array<{ id: string; hostPath: string; mode: WorkspaceMode }> | null;
}): Promise<string> {
  return withTimeout(TABLE_TRANSFORM_TIMEOUT_MS, async () => {
    if (!input.accountId) {
      throw new Error("envoyhome.bad_params: accountId required for table_transform");
    }
    if (!isTableTransformOp(input.args.op)) {
      throw new Error(
        `envoyhome.bad_params: op must be one of ${TABLE_TRANSFORM_OPS.join(", ")}`,
      );
    }
    const table = await loadTableFromToolArgs({
      ...input,
      accountId: input.accountId,
    });
    const transformArgs = parseTableTransformArgs(input.args);
    const outTable = runTableTransform(table, transformArgs);
    const uri =
      typeof input.args.path === "string" && input.args.path.trim()
        ? assertTableOutputPath(input.args.path.trim())
        : defaultTableUri(
            typeof input.args.op === "string" ? input.args.op : "table",
          );
    const out = resolveSandboxPath(
      toolPathOpts(input.paths, input.accountId, input, true, uri),
    );
    await mkdir(dirname(out.absolute), { recursive: true });
    const csv = tableToCsv(outTable.table);
    await writeFile(out.absolute, csv, "utf8");
    return JSON.stringify({
      uri,
      bytes: Buffer.byteLength(csv, "utf8"),
      op: input.args.op,
      summary: outTable.summary,
      preview: tableToGfm(outTable.table),
      rows: outTable.table.rows.length,
      cols: outTable.table.headers.length,
    });
  }, "table_transform");
}

/** Design §9.5k / P2-S2 — register jail table for local SQL. */
async function runSqlLoadTool(input: {
  args: Record<string, unknown>;
  paths: HomePaths;
  accountId?: string;
  workspaceRoot?: string | null;
  workspaceMode?: WorkspaceMode | null;
  workspaceMounts?: Array<{ id: string; hostPath: string; mode: WorkspaceMode }> | null;
}): Promise<string> {
  return withTimeout(LOCALSQL_TIMEOUT_MS, async () => {
    if (!input.accountId) {
      throw new Error("envoyhome.bad_params: accountId required for sql_load");
    }
    return runSqlLoad({
      args: input.args,
      paths: input.paths,
      accountId: input.accountId,
      ...(input.workspaceRoot !== undefined
        ? { workspaceRoot: input.workspaceRoot }
        : {}),
      ...(input.workspaceMode !== undefined
        ? { workspaceMode: input.workspaceMode }
        : {}),
      ...(input.workspaceMounts !== undefined
        ? { workspaceMounts: input.workspaceMounts }
        : {}),
    });
  }, "sql_load");
}

/** Design §9.5k / P2-S2 — allow-listed DuckDB query. */
async function runSqlQueryTool(input: {
  args: Record<string, unknown>;
  paths: HomePaths;
  accountId?: string;
  workspaceRoot?: string | null;
  workspaceMode?: WorkspaceMode | null;
  workspaceMounts?: Array<{ id: string; hostPath: string; mode: WorkspaceMode }> | null;
}): Promise<string> {
  return withTimeout(LOCALSQL_TIMEOUT_MS + 5_000, async () => {
    if (!input.accountId) {
      throw new Error("envoyhome.bad_params: accountId required for sql_query");
    }
    return runSqlQuery({
      args: input.args,
      paths: input.paths,
      accountId: input.accountId,
      ...(input.workspaceRoot !== undefined
        ? { workspaceRoot: input.workspaceRoot }
        : {}),
      ...(input.workspaceMode !== undefined
        ? { workspaceMode: input.workspaceMode }
        : {}),
      ...(input.workspaceMounts !== undefined
        ? { workspaceMounts: input.workspaceMounts }
        : {}),
    });
  }, "sql_query");
}

/** Design §9.5k — chart PNG. */
async function runChartTableTool(input: {
  args: Record<string, unknown>;
  paths: HomePaths;
  accountId?: string;
  workspaceRoot?: string | null;
  workspaceMode?: WorkspaceMode | null;
  workspaceMounts?: Array<{ id: string; hostPath: string; mode: WorkspaceMode }> | null;
}): Promise<string> {
  return withTimeout(CHART_TABLE_TIMEOUT_MS, async () => {
    if (!input.accountId) {
      throw new Error("envoyhome.bad_params: accountId required for chart_table");
    }
    if (!isChartType(input.args.chartType)) {
      throw new Error(
        `envoyhome.bad_params: chartType must be one of ${CHART_TYPES.join(", ")}`,
      );
    }
    const table = await loadTableFromToolArgs({
      ...input,
      accountId: input.accountId,
    });
    const series = extractChartSeries(table, {
      ...(typeof input.args.labelColumn === "string"
        ? { labelColumn: input.args.labelColumn }
        : {}),
      ...(typeof input.args.valueColumn === "string"
        ? { valueColumn: input.args.valueColumn }
        : {}),
    });
    const title =
      typeof input.args.title === "string" && input.args.title.trim()
        ? input.args.title.trim()
        : undefined;
    const { png, stats } = renderChartPng(input.args.chartType, series, {
      ...(title ? { title } : {}),
    });
    const uri =
      typeof input.args.path === "string" && input.args.path.trim()
        ? assertChartOutputPath(input.args.path.trim())
        : defaultChartUri(input.args.chartType);
    const out = resolveSandboxPath(
      toolPathOpts(input.paths, input.accountId, input, true, uri),
    );
    await mkdir(dirname(out.absolute), { recursive: true });
    await writeFile(out.absolute, png);
    const statsUri = uri.replace(/\.png$/i, ".json");
    const statsOut = resolveSandboxPath(
      toolPathOpts(input.paths, input.accountId, input, true, statsUri),
    );
    await writeFile(statsOut.absolute, JSON.stringify(stats, null, 2), "utf8");
    return JSON.stringify({
      uri,
      statsUri,
      bytes: png.length,
      mimeType: "image/png",
      chartType: input.args.chartType,
      points: series.values.length,
    });
  }, "chart_table");
}

/** Design §9.5k/P2-P — Mermaid → PNG. */
async function runRenderDiagramTool(input: {
  args: Record<string, unknown>;
  paths: HomePaths;
  accountId?: string;
  workspaceRoot?: string | null;
  workspaceMode?: WorkspaceMode | null;
  workspaceMounts?: Array<{ id: string; hostPath: string; mode: WorkspaceMode }> | null;
}): Promise<string> {
  return withTimeout(DIAGRAM_TIMEOUT_MS, async () => {
    if (!input.accountId) {
      throw new Error("envoyhome.bad_params: accountId required for render_diagram");
    }
    let mermaid = "";
    if (typeof input.args.mermaid === "string" && input.args.mermaid.trim()) {
      mermaid = input.args.mermaid;
    } else if (
      typeof input.args.sourcePath === "string" &&
      input.args.sourcePath.trim()
    ) {
      const src = input.args.sourcePath.trim().replace(/\\/g, "/");
      const ext = extname(src).toLowerCase();
      if (ext !== ".mmd" && ext !== ".md" && ext !== ".txt") {
        throw new Error(
          "envoyhome.bad_params: render_diagram sourcePath must be .mmd/.md/.txt",
        );
      }
      const resolved = resolveSandboxPath(
        toolPathOpts(input.paths, input.accountId, input, false, src),
      );
      mermaid = await readFile(resolved.absolute, "utf8");
    } else {
      throw new Error(
        "envoyhome.bad_params: render_diagram requires mermaid or sourcePath",
      );
    }
    // Validate early for clear errors
    assertSafeMermaidSource(mermaid);
    const theme =
      input.args.theme === "dark" ? "dark" : ("default" as const);
    const { png, kind, width, height } = await renderDiagramPng(mermaid, {
      theme,
    });
    const uri =
      typeof input.args.path === "string" && input.args.path.trim()
        ? assertDiagramOutputPath(input.args.path.trim())
        : defaultDiagramUri(kind);
    const out = resolveSandboxPath(
      toolPathOpts(input.paths, input.accountId, input, true, uri),
    );
    await mkdir(dirname(out.absolute), { recursive: true });
    await writeFile(out.absolute, png);
    return JSON.stringify({
      uri,
      bytes: png.length,
      mimeType: "image/png",
      kind,
      width,
      height,
      theme,
      kinds: [...DIAGRAM_KINDS],
    });
  }, "render_diagram");
}

/** Design §9.5k/P2-P — styled table → PNG. */
async function runRenderTableTool(input: {
  args: Record<string, unknown>;
  paths: HomePaths;
  accountId?: string;
  workspaceRoot?: string | null;
  workspaceMode?: WorkspaceMode | null;
  workspaceMounts?: Array<{ id: string; hostPath: string; mode: WorkspaceMode }> | null;
}): Promise<string> {
  return withTimeout(RENDER_TABLE_TIMEOUT_MS, async () => {
    if (!input.accountId) {
      throw new Error("envoyhome.bad_params: accountId required for render_table");
    }
    const table = await loadTableFromToolArgs({
      ...input,
      accountId: input.accountId,
    });
    assertTableCaps(table);
    const title =
      typeof input.args.title === "string" && input.args.title.trim()
        ? input.args.title.trim()
        : undefined;
    const theme =
      input.args.theme === "dark" ? "dark" : ("default" as const);
    const { png, rows, cols, width, height } = renderTablePng(table, {
      theme,
      ...(title ? { title } : {}),
    });
    const uri =
      typeof input.args.path === "string" && input.args.path.trim()
        ? assertRenderTableOutputPath(input.args.path.trim())
        : defaultRenderTableUri("table");
    const out = resolveSandboxPath(
      toolPathOpts(input.paths, input.accountId, input, true, uri),
    );
    await mkdir(dirname(out.absolute), { recursive: true });
    await writeFile(out.absolute, png);
    return JSON.stringify({
      uri,
      bytes: png.length,
      mimeType: "image/png",
      rows,
      cols,
      width,
      height,
      theme,
    });
  }, "render_table");
}

/** Design §9.5c — sandbox Office/PDF → GFM under output/extracts/. */
async function runExtractDocumentTool(input: {
  args: Record<string, unknown>;
  paths: HomePaths;
  accountId?: string;
  workspaceRoot?: string | null;
  workspaceMode?: WorkspaceMode | null;
  workspaceMounts?: Array<{ id: string; hostPath: string; mode: WorkspaceMode }> | null;
}): Promise<string> {
  if (!input.accountId) {
    throw new Error("envoyhome.bad_params: accountId required for extract_document");
  }
  const sourcePath =
    typeof input.args.sourcePath === "string" ? input.args.sourcePath.trim().replace(/\\/g, "/") : "";
  if (!sourcePath) {
    throw new Error("envoyhome.bad_params: extract_document requires sourcePath");
  }
  const ext = extname(sourcePath);
  if (!isExtractableExtension(ext)) {
    throw new Error(
      `envoyhome.bad_params: sourcePath extension not extractable (${ext || "none"})`,
    );
  }

  const src = resolveSandboxPath(
    toolPathOpts(input.paths, input.accountId, input, false, sourcePath),
  );
  const raw = await readFile(src.absolute);
  if (raw.length > DOCUMENT_EXTRACT_MAX_SOURCE_BYTES) {
    throw new Error(
      `envoyhome.bad_params: source exceeds ${DOCUMENT_EXTRACT_MAX_SOURCE_BYTES} bytes`,
    );
  }

  let gfm = await extractDocumentText(ext, raw);
  if (!gfm) {
    throw new Error(
      "envoyhome.bad_params: extract unavailable (unsupported, encrypted, scanned PDF, or malformed)",
    );
  }

  const {
    sliceExtractByPageRange,
    sliceExtractBySheetName,
    sliceExtractBySlideIndex,
  } = await import("./phase2-tools.js");
  const startPage =
    typeof input.args.startPage === "number"
      ? input.args.startPage
      : typeof input.args.pageStart === "number"
        ? input.args.pageStart
        : undefined;
  const endPage =
    typeof input.args.endPage === "number"
      ? input.args.endPage
      : typeof input.args.pageEnd === "number"
        ? input.args.pageEnd
        : startPage;
  let pages: { start: number; end: number } | undefined;
  if (startPage !== undefined && endPage !== undefined) {
    gfm = sliceExtractByPageRange(gfm, startPage, endPage);
    pages = { start: Math.floor(startPage), end: Math.floor(endPage) };
  }
  const sheetName =
    typeof input.args.sheetName === "string" && input.args.sheetName.trim()
      ? input.args.sheetName.trim()
      : undefined;
  if (sheetName) {
    gfm = sliceExtractBySheetName(gfm, sheetName);
  }
  const slideIndex =
    typeof input.args.slideIndex === "number"
      ? input.args.slideIndex
      : typeof input.args.slide === "number"
        ? input.args.slide
        : undefined;
  if (slideIndex !== undefined) {
    gfm = sliceExtractBySlideIndex(gfm, slideIndex);
  }

  const uri =
    typeof input.args.path === "string" && input.args.path.trim()
      ? assertExtractOutputPath(input.args.path.trim())
      : defaultExtractUri(sourcePath);

  const out = resolveSandboxPath(
    toolPathOpts(input.paths, input.accountId, input, true, uri),
  );
  await mkdir(dirname(out.absolute), { recursive: true });
  await writeFile(out.absolute, gfm, "utf8");

  // `text` is for workflow LLM prompts ({{step.extract.text}}); full body stays at uri.
  // Cap matches chat attach inline (§9.5a CHAT_MEDIA_EXTRACT_INLINE_CHARS).
  const inlineCap = 24_000;
  const truncated = gfm.length > inlineCap;
  const text = truncated
    ? `${gfm.slice(0, inlineCap).trimEnd()}\n\n…[truncated — read_file \`${uri}\` for remainder]`
    : gfm;

  return JSON.stringify({
    uri,
    extractChars: gfm.length,
    extractor: DOCUMENT_TEXT_EXTRACTOR_ID,
    sourcePath,
    text,
    ...(truncated ? { textTruncated: true } : {}),
    ...(pages ? { pages } : {}),
    ...(sheetName ? { sheetName } : {}),
    ...(slideIndex !== undefined ? { slideIndex: Math.floor(slideIndex) } : {}),
  });
}

/** Design §9.5j — copy jail Markdown into knowledge/ + reindex. */
async function runPromoteKnowledgeTool(input: {
  args: Record<string, unknown>;
  paths: HomePaths;
  accountId?: string;
  workspaceRoot?: string | null;
  workspaceMode?: WorkspaceMode | null;
  workspaceMounts?: Array<{ id: string; hostPath: string; mode: WorkspaceMode }> | null;
  knowledge?: import("./knowledge-service.js").KnowledgeService | null;
}): Promise<string> {
  if (!input.accountId) {
    throw new Error("envoyhome.bad_params: accountId required for promote_knowledge");
  }
  const sourcePath =
    typeof input.args.sourcePath === "string"
      ? input.args.sourcePath.trim().replace(/\\/g, "/")
      : "";
  if (!sourcePath) {
    throw new Error("envoyhome.bad_params: promote_knowledge requires sourcePath");
  }
  const { promoteKnowledgeFile } = await import("./promote-knowledge.js");
  const result = await promoteKnowledgeFile({
    accountId: input.accountId,
    paths: input.paths,
    sourcePath,
    overwrite: input.args.overwrite === true,
    ...(typeof input.args.destName === "string" && input.args.destName.trim()
      ? { destName: input.args.destName.trim() }
      : {}),
    ...(input.knowledge ? { knowledge: input.knowledge } : { knowledge: null }),
    ...(input.workspaceRoot != null ? { workspaceRoot: input.workspaceRoot } : {}),
    ...(input.workspaceMode != null ? { workspaceMode: input.workspaceMode } : {}),
    ...(input.workspaceMounts != null ? { workspaceMounts: input.workspaceMounts } : {}),
  });
  return JSON.stringify(result);
}

async function runPhase2Tool(
  input: Parameters<typeof runExtendedWorkflowTool>[0],
  tool: string,
  origin: "attended" | "unattended",
): Promise<string> {
  const {
    runMessageTool,
    runSessionsListTool,
    runSessionsHistoryTool,
    runSessionsStatusTool,
    runSessionsSendTool,
    runViewImageTool,
    runImageGenerateTool,
    runSpawnHelperTool,
    runTaskTool,
  } = await import("./phase2-tools.js");
  const { appendTranscriptLine, readTranscript } = await import("@envoyhome/harness-host");
  if (!input.accountId) {
    throw new Error(`envoyhome.bad_params: accountId required for ${tool}`);
  }
  if (tool === "message") {
    const { resolveSandboxPath } = await import("./fs-jail.js");
    return runMessageTool({
      args: input.args,
      accountId: input.accountId,
      channels: input.channels,
      bindings: input.channels.bindings,
      privacyMode: input.channels.getPrivacyMode() ?? null,
      ...(input.toolPolicy ? { toolPolicy: input.toolPolicy } : {}),
      resolveMediaPath: async (rel) => {
        const resolved = resolveSandboxPath({
          accountFilesRoot: input.paths.accountFiles(input.accountId!),
          shareRoot: input.paths.shareDir,
          path: rel,
          write: false,
          ...(input.workspaceRoot ? { workspaceRoot: input.workspaceRoot } : {}),
          ...(input.workspaceMode ? { workspaceMode: input.workspaceMode } : {}),
          ...(input.workspaceMounts ? { workspaceMounts: input.workspaceMounts } : {}),
        });
        // Return the original relative path (jail-validated by resolve).
        void resolved.absolute;
        return rel.replace(/\\/g, "/");
      },
    });
  }
  if (tool === "sessions_list") {
    if (!input.sessions) throw new Error("envoyhome.tool_unavailable: sessions not configured");
    return runSessionsListTool({
      args: input.args,
      accountId: input.accountId,
      sessions: input.sessions,
    });
  }
  if (tool === "sessions_history") {
    if (!input.sessions) throw new Error("envoyhome.tool_unavailable: sessions not configured");
    return runSessionsHistoryTool({
      args: input.args,
      accountId: input.accountId,
      sessions: input.sessions,
      readTranscript,
    });
  }
  if (tool === "sessions_status") {
    if (!input.sessions) throw new Error("envoyhome.tool_unavailable: sessions not configured");
    return runSessionsStatusTool({
      args: input.args,
      accountId: input.accountId,
      sessions: input.sessions,
    });
  }
  if (tool === "sessions_send") {
    if (!input.sessions) throw new Error("envoyhome.tool_unavailable: sessions not configured");
    return runSessionsSendTool({
      args: input.args,
      accountId: input.accountId,
      sessions: input.sessions,
      origin,
      ...(input.sessionId ? { fromSessionId: input.sessionId } : {}),
      appendLine: appendTranscriptLine,
      ...(input.sessionsSendWake ? { wake: input.sessionsSendWake } : {}),
    });
  }
  if (tool === "view_image") {
    return runViewImageTool({
      args: input.args,
      accountId: input.accountId,
      paths: input.paths,
      workspaceRoot: input.workspaceRoot ?? null,
      workspaceMode: input.workspaceMode ?? null,
      workspaceMounts: input.workspaceMounts ?? null,
      ...(input.visionDescribe ? { visionDescribe: input.visionDescribe } : {}),
      ...(input.httpFetchImpl ? { httpFetch: input.httpFetchImpl } : {}),
    });
  }
  if (tool === "image_generate") {
    return runImageGenerateTool({
      args: input.args,
      accountId: input.accountId,
      paths: input.paths,
      origin,
      privacyMode: input.channels.getPrivacyMode() ?? null,
      mediaGenerate: input.mediaGenerate ?? null,
      ...(input.imageGenerateImpl ? { generateImpl: input.imageGenerateImpl } : {}),
      ...(input.enqueueImageGenerate ? { enqueueGenerate: input.enqueueImageGenerate } : {}),
    });
  }
  if (tool === "task") {
    if (!input.runMeshChild && !input.spawnHelperComplete) {
      throw new Error("envoyhome.tool_unavailable: task not configured");
    }
    return runTaskTool({
      args: input.args,
      accountId: input.accountId,
      origin,
      helperDepth: input.helperDepth ?? 0,
      ...(input.harnessBrowserPack === true ? { harnessBrowserPack: true } : {}),
      ...(input.runMeshChild ? { runMeshChild: input.runMeshChild } : {}),
      ...(input.spawnHelperComplete ? { complete: input.spawnHelperComplete } : {}),
      ...(input.abortSignal ? { signal: input.abortSignal } : {}),
    });
  }
  if (tool === "spawn_helper") {
    if (!input.runMeshChild && !input.spawnHelperComplete) {
      throw new Error("envoyhome.tool_unavailable: spawn_helper not configured");
    }
    return runSpawnHelperTool({
      args: input.args,
      accountId: input.accountId,
      origin,
      helperDepth: input.helperDepth ?? 0,
      ...(input.harnessBrowserPack === true ? { harnessBrowserPack: true } : {}),
      ...(input.runMeshChild ? { runMeshChild: input.runMeshChild } : {}),
      ...(input.spawnHelperComplete ? { complete: input.spawnHelperComplete } : {}),
      ...(input.abortSignal ? { signal: input.abortSignal } : {}),
    });
  }
  throw new Error(`envoyhome.bad_params: unknown phase2 tool ${tool}`);
}

/** Design §7.4 — chat-native schedule propose / confirm / list / change. */
async function runScheduleTool(input: {
  args: Record<string, unknown>;
  accountId?: string;
  schedules?: ScheduleService | null;
  workflows?: WorkflowStore | null;
  skills: SkillService;
  channels: ChannelService;
  webSearch?: WebSearchService | null;
  browserControl?: BrowserControlService | null;
  mcpHub?: McpHub | null;
  clientContext?: import("./client-context.js").ClientTurnContext;
  sessionId?: string;
  sessions?: import("./sessions.js").SessionStore | null;
  onScheduleCandidates?: (info: {
    candidates: string[];
    detail: string;
    reason: string;
  }) => void;
}): Promise<string> {
  const surfaceAmbiguous = (
    proposal: { reason: string; error: string; candidates?: string[] },
    detail: string,
  ): string | undefined => {
    if (!proposal.candidates || proposal.candidates.length === 0) return undefined;
    input.onScheduleCandidates?.({
      candidates: proposal.candidates,
      detail,
      reason: proposal.reason,
    });
    return JSON.stringify({
      ok: false,
      reason: proposal.reason,
      error: proposal.error,
      candidates: proposal.candidates,
      // Choice chips are already emitted when onScheduleCandidates is wired —
      // prefer that path; do not also open ask_user (duplicate cards).
      note:
        "Time is ambiguous — a choice card was offered to the user with these candidates. Wait for their pick (or quote one candidate exactly) and schedule propose again with that phrase as text. Do not call ask_user for the same options. For event+reminder lines the user can also rewrite with a comma (or pick a canonical candidate) and call schedule propose again — the resolver still owns WHEN; do not pass whenInstant.",
    });
  };
  if (!input.schedules) {
    throw new Error("envoyhome.tool_unavailable: schedule service not configured");
  }
  if (!input.accountId) {
    throw new Error("envoyhome.bad_params: accountId required for schedule");
  }
  const accountId = input.accountId;
  const action =
    typeof input.args.action === "string" ? input.args.action.trim().toLowerCase() : "";
  if (
    action !== "propose" &&
    action !== "confirm" &&
    action !== "list" &&
    action !== "reschedule" &&
    action !== "enable" &&
    action !== "remove" &&
    action !== "rename"
  ) {
    throw new Error(
      "envoyhome.bad_params: schedule action must be propose | confirm | list | reschedule | enable | remove | rename",
    );
  }
  await input.schedules.watchAccount(accountId);

  if (action === "list") {
    const jobs = await input.schedules.store.listJobs(accountId);
    const rows = jobs
      .filter((j) => j.payload.kind !== "system")
      .slice(0, 40)
      .map((j) => ({
        id: j.id,
        name: j.name,
        enabled: j.enabled,
        kind: j.spec.kind,
        when: describeScheduleSpec(j.spec),
        nextRunAt: j.nextRunAt,
        payloadKind: j.payload.kind,
        source: j.source,
      }));
    return JSON.stringify({ jobs: rows });
  }

  if (action === "reschedule") {
    const jobId = await resolveScheduleJobId(input.schedules, accountId, input.args);
    const text = typeof input.args.text === "string" ? input.args.text.trim() : "";
    if (!text) {
      throw new Error(
        "envoyhome.bad_params: schedule reschedule requires text (user WHEN phrasing)",
      );
    }
    if (
      input.args.whenInstant !== undefined ||
      input.args.cronExpr !== undefined ||
      input.args.everyMs !== undefined ||
      input.args.spec !== undefined
    ) {
      throw new Error(
        "envoyhome.bad_params: schedule reschedule refuses whenInstant/cronExpr/everyMs/spec — pass natural-language text only",
      );
    }
    const proposal = await input.schedules.proposeFromText(accountId, text, undefined, {
      replacesJobId: jobId,
      ...(input.clientContext ? { clientContext: input.clientContext } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    });
    if ("error" in proposal) {
      const soft = surfaceAmbiguous(proposal, text);
      if (soft) return soft;
      throw new Error(`envoyhome.bad_params: ${formatProposeFailure(proposal)}`);
    }
    return JSON.stringify({
      proposalId: proposal.proposalId,
      replacesJobId: jobId,
      resolvedLocal: proposal.resolvedLocal,
      kind: proposal.spec.kind,
      timeZone: proposal.spec.timeZone,
      ...(proposal.relativeHint ? { relativeHint: proposal.relativeHint } : {}),
      ...(proposal.nextRunAt ? { nextRunAt: proposal.nextRunAt } : {}),
      note: "Not changed — call schedule confirm with this proposalId after the user agrees. Quote resolvedLocal.",
    });
  }

  if (action === "enable" || action === "remove" || action === "rename") {
    const jobId = await resolveScheduleJobId(input.schedules, accountId, input.args);
    if (action === "remove") {
      await input.schedules.removeJob(accountId, jobId);
      return JSON.stringify({ removed: true, jobId });
    }
    if (action === "rename") {
      const name = typeof input.args.name === "string" ? input.args.name.trim() : "";
      if (!name) {
        throw new Error("envoyhome.bad_params: schedule rename requires name");
      }
      const job = await input.schedules.updateJob(accountId, jobId, { name });
      return JSON.stringify({ renamed: true, job: { id: job.id, name: job.name } });
    }
    if (typeof input.args.enabled !== "boolean") {
      throw new Error("envoyhome.bad_params: schedule enable requires enabled true or false");
    }
    const job = await input.schedules.updateJob(accountId, jobId, {
      enabled: input.args.enabled,
    });
    return JSON.stringify({
      enabled: job.enabled,
      job: { id: job.id, name: job.name, enabled: job.enabled, nextRunAt: job.nextRunAt },
    });
  }

  if (action === "propose") {
    // V-CRON-11 — WHEN is resolver-only; refuse invented structured specs in the fence.
    if (
      input.args.whenInstant !== undefined ||
      input.args.cronExpr !== undefined ||
      input.args.everyMs !== undefined ||
      input.args.spec !== undefined
    ) {
      throw new Error(
        "envoyhome.bad_params: schedule propose refuses whenInstant/cronExpr/everyMs/spec — pass natural-language text only",
      );
    }
    const text =
      typeof input.args.text === "string"
        ? input.args.text.trim()
        : "";
    if (!text) {
      throw new Error(
        "envoyhome.bad_params: schedule propose requires text (user WHEN phrasing)",
      );
    }
    const timeZone =
      typeof input.args.timeZone === "string" && input.args.timeZone.trim()
        ? input.args.timeZone.trim()
        : undefined;
    const message =
      typeof input.args.message === "string" && input.args.message.trim()
        ? input.args.message.trim()
        : undefined;
    const proposal = await input.schedules.proposeFromText(accountId, text, timeZone, {
      ...(message ? { message } : {}),
      ...(input.clientContext ? { clientContext: input.clientContext } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    });
    if ("error" in proposal) {
      const soft = surfaceAmbiguous(proposal, text);
      if (soft) return soft;
      throw new Error(`envoyhome.bad_params: ${formatProposeFailure(proposal)}`);
    }
    return JSON.stringify({
      proposalId: proposal.proposalId,
      resolvedLocal: proposal.resolvedLocal,
      kind: proposal.spec.kind,
      timeZone: proposal.spec.timeZone,
      expiresAt: proposal.expiresAt,
      ...(proposal.relativeHint ? { relativeHint: proposal.relativeHint } : {}),
      ...(proposal.nextRunAt ? { nextRunAt: proposal.nextRunAt } : {}),
      ...(proposal.spec.whenInstant ? { whenInstant: proposal.spec.whenInstant } : {}),
      ...(proposal.spec.cronExpr ? { cronExpr: proposal.spec.cronExpr } : {}),
      ...(proposal.spec.everyMs !== undefined ? { everyMs: proposal.spec.everyMs } : {}),
      ...(proposal.payload.message ? { message: proposal.payload.message } : {}),
      note: "Not armed — call schedule confirm with this proposalId after the user agrees. Quote resolvedLocal (and relativeHint if present) to the user.",
    });
  }

  // confirm — same payload validation as home.confirmSchedule
  const proposalId =
    typeof input.args.proposalId === "string" ? input.args.proposalId.trim() : "";
  if (!proposalId) {
    throw new Error("envoyhome.bad_params: schedule confirm requires proposalId");
  }
  if (
    input.schedules &&
    !input.schedules.store.getProposal(proposalId) &&
    input.sessions &&
    input.sessionId &&
    input.accountId
  ) {
    const meta = await input.sessions.get(input.accountId, input.sessionId);
    const armed = meta?.scheduleArmedProposals?.[proposalId];
    if (armed?.jobId) {
      const jobs = await input.schedules.store.listJobs(input.accountId);
      const job = jobs.find((j) => j.id === armed.jobId);
      if (job) {
        return JSON.stringify({
          armed: true,
          alreadyConfirmed: true,
          job: {
            id: job.id,
            enabled: job.enabled,
            nextRunAt: job.nextRunAt,
            name: job.name,
          },
        });
      }
    }
  }
  const overrides: {
    name?: string;
    payload?: Awaited<ReturnType<typeof resolveAndValidateUserSchedulePayload>>;
  } = {};
  if (typeof input.args.name === "string" && input.args.name.trim()) {
    overrides.name = input.args.name.trim();
  }
  if (input.args.payload !== undefined) {
    if (!input.workflows) {
      throw new Error("envoyhome.tool_unavailable: workflows not configured for schedule");
    }
    await input.workflows.ensureLoaded();
    overrides.payload = await resolveAndValidateUserSchedulePayload({
      raw: input.args.payload,
      accountId,
      hasWorkflow: (workflowId, aid) => !!input.workflows!.getWorkflow(workflowId, aid),
      knownToolNames: workflowToolNameSet({
        skills: input.skills,
        channels: input.channels,
        ...(input.webSearch !== undefined ? { webSearch: input.webSearch } : {}),
        ...(input.browserControl !== undefined
          ? { browserControl: input.browserControl }
          : {}),
        ...(input.mcpHub !== undefined ? { mcpHub: input.mcpHub } : {}),
      }),
    });
  }
  const replacing = input.schedules.store.getProposal(proposalId)?.replacesJobId;
  const job = await input.schedules.confirmProposal(accountId, proposalId, overrides);
  return JSON.stringify({
    armed: !replacing,
    ...(replacing ? { updated: true, jobId: job.id } : {}),
    job: {
      id: job.id,
      enabled: job.enabled,
      nextRunAt: job.nextRunAt,
      name: job.name,
    },
  });
}

async function resolveScheduleJobId(
  schedules: ScheduleService,
  accountId: string,
  args: Record<string, unknown>,
): Promise<string> {
  const jobId = typeof args.jobId === "string" ? args.jobId.trim() : "";
  if (jobId) return jobId;
  const name = typeof args.jobName === "string" ? args.jobName.trim() : "";
  if (!name) {
    throw new Error("envoyhome.bad_params: schedule change requires jobId");
  }
  const jobs = await schedules.store.listJobs(accountId);
  const hits = jobs.filter((j) => j.payload.kind !== "system" && j.name === name);
  if (hits.length === 1 && hits[0]) return hits[0].id;
  if (hits.length === 0) {
    throw new Error("envoyhome.bad_params: unknown schedule name");
  }
  throw new Error("envoyhome.bad_params: schedule name is ambiguous — pass jobId");
}

/** SSRF-safe fetch wrapper for workflow http_fetch (fetch-compatible). */
export async function workflowHttpFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input instanceof Request
          ? input.url
          : String(input);
  assertPublicHttpsUrl(url);
  return fetch(url, { ...(init ?? {}), method: "GET", redirect: "error" });
}
