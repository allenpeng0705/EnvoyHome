// Thin Settings shell — Design §10. Persistent WS, live events, Chat / Models / Pairing.

import QRCode from "qrcode";
import {
  COST_TIERS,
  costRankSelectValue,
  costTierForRank,
  listPresetModels,
  listProviderPresets,
  presetById,
  resolveModelProfile,
} from "./provider-presets.js";
import {
  LOCALE_OPTIONS,
  applyDomI18n,
  getLocale,
  initLocale,
  onLocaleChange,
  setLocale,
  t,
} from "./i18n/index.js";
import {
  THEME_OPTIONS,
  getThemePreference,
  initTheme,
  onThemeChange,
  resolvedTheme,
  setThemePreference,
} from "./theme.js";
import {
  isLocalChatEngineProvider,
  mergeStrataStatusForActions,
  strataChatEngineSignature,
  strataInstallVisible,
  strataPrimaryAction,
  strataServingAwaitingSelect,
  strataSummaryInUse,
  strataUninstallVisible,
} from "./strata-ui.js";
import { graphToYaml, yamlToGraph } from "./workflow-model.js";
import {
  SCENE_TEMPLATES,
  assertPresenceSceneAllowed,
  buildStandingOrderFromScene,
  isSceneStandingOrderId,
} from "./scenes-model.js";
import {
  classifyChatFormat,
  humanizeScheduleChatText,
  renderChatMarkdown,
} from "./chat-markdown.js";
import { extractSandboxFilePaths, parseSandboxArtifactHref } from "./sandbox-paths.js";
import { installAppUpdate } from "./app-update.js";
import { mountWorkflowCanvas } from "./workflow-canvas.js";

const DEFAULT_WS = "ws://127.0.0.1:4780/ws";

/** Align with packages/daemon/src/promote-paths.ts (Design §9.5j). */
function canPromoteKnowledgePathClient(path) {
  const p = String(path || "")
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .trim();
  if (!p || p.includes("..") || p.startsWith("/")) return false;
  if (!/\.(md|markdown)$/i.test(p)) return false;
  return (
    p.startsWith("output/extracts/") ||
    p.startsWith("uploads/") ||
    p.startsWith("documents/") ||
    p.startsWith("output/exports/") ||
    /\.extract\.md$/i.test(p)
  );
}

/** @type {Map<string, ReturnType<typeof mountWorkflowCanvas>>} */
const wfDemoCanvases = new Map();
/** Live demo test-run correlation (Settings Workflows). */
/** @type {{ sampleKey: string, workflowId: string, runId?: string } | null} */
let wfDemoLive = null;

/** Illustrative SKILL.md — teach the format; not auto-installed. */
const SKILL_MD_HOWTO_EXAMPLE = `---
name: household-tone
description: Warm, practical home-assistant voice. Use for everyday household help.
---

# Household tone

When helping with this home:

- Prefer short, practical answers over essays.
- Speak like a calm household helper — clear and warm, not corporate.
- Do not invent family members or device state.
- Before any home change (lights, locks, climate), confirm intent in plain language.
- Never claim a device action succeeded unless a tool result says so.
`;

/** Default editable persona — mirrors packages/memory DEFAULT_IDENTITY_MD. */
const DEFAULT_IDENTITY_MD = `# EnvoyHome

I am EnvoyHome, your household AI assistant.

## Voice
- Friendly, clear, and practical.
- Prefer short answers unless the user asks for detail.

## Home
- Help with everyday questions, memory, and (when Home tools are available) the household.

## Learned
<!-- The assistant may propose additions here from chat; you can edit freely. -->
`;

/** Blank starter for New workflow (one document). */
const WORKFLOW_NEW_TEMPLATE = `id: my_workflow
match:
  keywords: ["example phrase"]
steps:
  - id: reply
    type: llm_summarize
    prompt: "One short helpful reply."
`;

/**
 * Demo workflows use demo_* ids and enabled: false so they do not steal live keyword
 * matches until the user enables them. Try sample still works via home.runWorkflow.
 * Saved demo_* copies stay under the sample cards, not in the main workflow list.
 */
const isDemoWorkflowId = (id) => String(id || "").startsWith("demo_");
const yamlWorkflowId = (yaml) => {
  const m = /^id:\s*([^\s#]+)/m.exec(String(yaml || ""));
  return m ? m[1] : "";
};

/**
 * Document pipeline demo: Office/PDF → Markdown (anydoc) → LLM summarize → Word out.
 * Requires documents/report.docx (or change sourcePath). Uses {{step.extract.text}}.
 */
const WORKFLOW_HOWTO_DOCS = `id: demo_doc_summarize
enabled: false
match:
  keywords: ["summarize document", "summarize doc"]
steps:
  - id: extract
    type: tool
    name: extract_document
    args:
      sourcePath: documents/report.docx
    x: 40
    y: 100
  - id: summarize
    type: llm_summarize
    prompt: |
      Summarize the following document in 5–8 short bullet points for the household:

      {{step.extract.text}}
    out: summary
    x: 300
    y: 100
  - id: export
    type: tool
    name: export_document
    args:
      format: docx
      title: Summary
    args_from:
      markdown: step.summarize
    x: 560
    y: 100
`;

/**
 * Deck + data demo: table_transform → chart_table (fixed path) → export_document pptx.
 * Prefer core → local SQL (DuckDB when ready) → Owner MCP (Design §9.5k).
 * Chart uses a fixed path so the pptx markdown can reference it without args_from.
 */
const WORKFLOW_HOWTO_DECK = `id: demo_deck_from_data
enabled: false
match:
  keywords: ["deck from data", "pptx chart"]
steps:
  - id: transform
    type: tool
    name: table_transform
    args:
      op: summarize
      markdown: |
        | Region | Sales |
        |--------|------:|
        | North | 12 |
        | South | 9 |
        | East | 15 |
    x: 40
    y: 80
  - id: chart
    type: tool
    name: chart_table
    args:
      chartType: bar
      title: Sales by region
      path: output/charts/demo-sales.png
      markdown: |
        | Region | Sales |
        |--------|------:|
        | North | 12 |
        | South | 9 |
        | East | 15 |
    x: 300
    y: 80
  - id: export
    type: tool
    name: export_document
    args:
      format: pptx
      title: Sales deck
      markdown: |
        # Sales review
        <!-- slide layout=section -->
        <!-- slide notes: Open with the regional story -->

        ## By region
        <!-- slide layout=title_bullets -->
        - North / South / East
        - See chart on next slide

        ## Build vs buy
        <!-- slide layout=comparison -->
        Build | Buy
        - Own the stack
        - Faster iterate
        - Lower ops
        - Vendor roadmap

        ## Customer voice
        <!-- slide layout=quote -->
        Customers love the simplicity.
        — Jane, Owner

        ## Chart
        <!-- slide layout=title_only -->
        ![Sales](output/charts/demo-sales.png)
    x: 560
    y: 80
`;

/** Reference §7.2.1 path: clean table → chart → export (mirrors samples/workflows/reference_data_pipeline.yml). */
const WORKFLOW_HOWTO_DATA_PIPELINE = `id: demo_data_pipeline
enabled: false
match:
  keywords: ["data pipeline sample", "reference data pipeline"]
steps:
  - id: prep
    type: tool
    name: table_transform
    args:
      op: normalize
      markdown: |
        | Region | Sales |
        |--------|------:|
        | North | 12 |
        | South | 9 |
        | East | 15 |
        | North | 12 |
    x: 40
    y: 80
  - id: chart
    type: tool
    name: chart_table
    args_from:
      markdown: step.prep.preview
    args:
      chartType: bar
      title: Sales by region (cleaned)
      path: output/charts/demo-data-pipeline.png
    x: 300
    y: 80
  - id: export_csv
    type: tool
    name: export_document
    args_from:
      markdown: step.prep.preview
    args:
      format: csv
      title: Cleaned sales
      path: output/exports/demo-data-pipeline.csv
    x: 560
    y: 80
  - id: export_xlsx
    type: tool
    name: export_document
    args_from:
      markdown: step.prep.preview
    args:
      format: xlsx
      title: Cleaned sales
      path: output/exports/demo-data-pipeline.xlsx
    x: 560
    y: 200
`;

/**
 * Offline SQL join demo — greyed in UI until DuckDB ready (catalogue available).
 * Prefer after core table_transform when a true join is needed (Design §9.5k / P2-S).
 */
const WORKFLOW_HOWTO_SQL = `id: demo_sql_join_chart
enabled: false
match:
  keywords: ["sql join", "duckdb join", "join csv"]
steps:
  - id: load_sales
    type: tool
    name: sql_load
    args:
      name: sales
      sourcePath: documents/sales.csv
    x: 40
    y: 60
  - id: load_regions
    type: tool
    name: sql_load
    args:
      name: regions
      sourcePath: documents/regions.csv
    x: 40
    y: 200
  - id: join
    type: tool
    name: sql_query
    args:
      sql: |
        SELECT r.region, SUM(s.amount) AS total
        FROM sales s
        JOIN regions r ON s.region_id = r.id
        GROUP BY r.region
        ORDER BY total DESC
      path: output/tables/demo-sql-join.csv
    x: 300
    y: 120
  - id: chart
    type: tool
    name: chart_table
    args:
      chartType: bar
      title: Sales by region
      path: output/charts/demo-sql-join.png
      sourcePath: output/tables/demo-sql-join.csv
    x: 560
    y: 120
`;

/**
 * Web clip demo: https page → readable Markdown → summarize → documents/ + promote.
 * Needs Connections → Web search enabled (fetch/Oasis extract). Uses {{step.extract.markdown}}.
 */

const WORKFLOW_HOWTO_WEB = `id: demo_web_clip
enabled: false
match:
  keywords: ["clip page", "web clip", "summarize url"]
steps:
  - id: extract
    type: tool
    name: web_extract
    args:
      url: https://example.com/
      maxChars: 6000
    x: 40
    y: 100
  - id: summarize
    type: llm_summarize
    prompt: |
      Summarize this page for the household in 5–8 short bullet points.
      Keep any important links:

      {{step.extract.markdown}}
    out: summary
    x: 300
    y: 100
  - id: save
    type: tool
    name: write_file
    args:
      path: documents/web-clip.md
    args_from:
      content: step.summarize
    x: 560
    y: 100
  - id: promote
    type: tool
    name: promote_knowledge
    args:
      sourcePath: documents/web-clip.md
    x: 820
    y: 100
`;

/** Linear multi-step demo: draft → title → save file. */
const WORKFLOW_HOWTO_LINEAR = `id: demo_morning_brief
enabled: false
match:
  keywords: ["morning brief"]
steps:
  - id: draft
    type: llm_summarize
    prompt: "Write one warm, practical morning brief line for the household (weather/mood optional). One sentence only."
    out: brief
    x: 40
    y: 100
  - id: title
    type: llm_fill
    prompt: "Turn the brief into a short title of at most 6 words. Reply with the title only."
    out: headline
    x: 280
    y: 100
  - id: save
    type: tool
    name: write_file
    args:
      path: notes/morning-brief.txt
    args_from:
      content: brief
    x: 520
    y: 100
`;

/** Branched demo — tool names from home.listWorkflowTools. */
const WORKFLOW_HOWTO_BRANCH = `id: demo_intake_triage
enabled: false
match:
  keywords: ["intake", "ticket"]
entry: classify
nodes:
  - id: classify
    type: llm_fill
    prompt: "Classify the message. Reply with exactly one word and nothing else: normal or urgent."
    out: bucket
    x: 40
    y: 140
  - id: note_normal
    type: tool
    name: write_file
    args:
      path: notes/intake-normal.txt
      content: "normal"
    x: 300
    y: 40
  - id: note_urgent
    type: tool
    name: write_file
    args:
      path: notes/intake-urgent.txt
      content: "urgent"
    x: 300
    y: 240
edges:
  - from: classify
    to: note_normal
    when: "bucket == 'normal'"
  - from: classify
    to: note_urgent
    when: "bucket == 'urgent'"
`;

/**
 * Complex demo: parallel LLM fan-out, join:all barrier, then conditional tool edges.
 * Opens cleanly in Diagram (x/y) and YAML. Not auto-installed.
 */
const WORKFLOW_HOWTO_COMPLEX = `id: demo_household_intake
enabled: false
match:
  keywords: ["household intake", "log note"]
entry: classify
nodes:
  - id: classify
    type: llm_fill
    prompt: "Classify the message as chores, guest, or urgent. Reply with exactly one word and nothing else: chores, guest, or urgent."
    out: kind
    x: 40
    y: 180
  - id: summary
    type: llm_summarize
    prompt: "Write one short household summary of the user's message."
    out: note
    x: 300
    y: 40
  - id: actions
    type: llm_fill
    prompt: "List at most three short action items as a comma-separated line."
    out: todos
    x: 300
    y: 320
  - id: merge
    type: llm_summarize
    prompt: "Combine the summary and action items into one short paragraph for the household log. Prefer plain language."
    out: body
    join: all
    x: 560
    y: 180
  - id: save_log
    type: tool
    name: write_file
    args:
      path: notes/household-intake.txt
    args_from:
      content: body
    x: 820
    y: 40
  - id: save_chores
    type: tool
    name: write_file
    args:
      path: notes/chores.txt
    args_from:
      content: body
    x: 820
    y: 180
  - id: flag_urgent
    type: tool
    name: write_file
    args:
      path: notes/urgent-flag.txt
      content: "urgent intake"
    x: 820
    y: 320
edges:
  - from: classify
    to: summary
  - from: classify
    to: actions
  - from: summary
    to: merge
  - from: actions
    to: merge
  - from: merge
    to: save_log
  - from: merge
    to: save_chores
    when: "kind == 'chores'"
  - from: merge
    to: flag_urgent
    when: "kind == 'urgent'"
`;

const NAV_ICON = {
  chat: `<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>`,
  homeChat: `<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>`,
  schedulesChat: `<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>`,
  llm: `<path d="M12 3l1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5L12 3z"/><path d="M5 16l.8 2.2L8 19l-2.2.8L5 22l-.8-2.2L2 19l2.2-.8L5 16z"/><path d="M19 13l.6 1.8L21.4 15.4 19.6 16 19 17.8l-.6-1.8L16.6 15.4l1.8-.6L19 13z"/>`,
  connections: `<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>`,
  automation: `<path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>`,
  // DAG / branching flow — distinct from Skills bolt.
  workflows: `<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="8.5" y="14" width="7" height="7" rx="1"/><path d="M10 6.5h4M12 10v4"/>`,
  system: `<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>`,
};

const VIEWS = [
  { id: "chat", labelKey: "nav.chat" },
  // Hidden until HA configured+enabled (Design §5.7.8 / V-UX-8).
  { id: "homeChat", labelKey: "nav.homeChat" },
  { id: "schedulesChat", labelKey: "nav.schedulesChat" },
  { id: "llm", labelKey: "nav.llm" },
  { id: "connections", labelKey: "nav.connections" },
  // Product label is Skills (agent-familiar); view id stays automation for deep links.
  { id: "automation", labelKey: "nav.skills" },
  // Workflows are a top-level sidebar item (not a Skills tab).
  { id: "workflows", labelKey: "nav.workflows" },
  { id: "system", labelKey: "nav.system" },
];

function navItemIcon(id) {
  const paths = NAV_ICON[id] || NAV_ICON.system;
  return `<svg class="nav-item-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

/** @type {"models" | "local" | "routing" | "memory"} */
let llmTab = "models";
/** Mesh Phase 71: collapse does-not-fit Strata packs behind "show too big". */
let strataShowTooBig = false;
/** Poll timer while Strata install/download is detached. */
let strataJobPollTimer = null;
/** Prevent stacked getStrataStatus + showView while a poll tick is in flight. */
let strataPollInFlight = false;
/** Serialize Local Model rebuilds after Strata jobs (avoid stacked showView flash). */
let strataLocalRefreshInFlight = false;
let strataLocalRefreshQueued = false;
/** Latest full `home.getStrataStatus` — WS poll patches omit running/selected. */
let lastStrataFullStatus = null;
/** Re-render Model Provider tab when Strata chat-engine signature changes. */
let lastStrataChatSig = "";
let lastLocalChatSig = "";

/** True when the main LLM settings page is visible (not Chat / Connections / …). */
function isActiveLlmView() {
  return activeView === "llm";
}

function refreshLlmModelsTabIfNeeded() {
  if (llmTab === "models" && isActiveLlmView()) void showView("llm");
}

function noteLocalEngineChatSig(localStatus) {
  if (!localStatus || typeof localStatus !== "object") return;
  const sig = `${localStatus.enabled === true ? 1 : 0}:${localStatus.healthy === true ? 1 : 0}:${String(localStatus.mode || "")}`;
  if (sig !== lastLocalChatSig) {
    lastLocalChatSig = sig;
    refreshLlmModelsTabIfNeeded();
  }
}

function noteStrataChatSig(st) {
  const sig = strataChatEngineSignature(st);
  if (sig && sig !== lastStrataChatSig) {
    lastStrataChatSig = sig;
    refreshLlmModelsTabIfNeeded();
  }
}

/** Full Local Model refresh — coalesces concurrent completion/poll rebuilds. */
function refreshLocalForStrata() {
  if (llmTab !== "local" || !isActiveLlmView()) return;
  if (strataLocalRefreshInFlight) {
    strataLocalRefreshQueued = true;
    return;
  }
  strataLocalRefreshInFlight = true;
  void showView("local").finally(() => {
    strataLocalRefreshInFlight = false;
    if (strataLocalRefreshQueued) {
      strataLocalRefreshQueued = false;
      refreshLocalForStrata();
    }
  });
}

/**
 * Wait until Strata job clears `operationInProgress`, then rebuild once.
 * Progress `done` fires before the daemon finally-block clears the job flag.
 */
async function refreshLocalWhenStrataIdle() {
  /** @type {Record<string, unknown>|undefined} */
  let last = undefined;
  let idle = false;
  for (let i = 0; i < 30; i++) {
    try {
      const st = await rpc("home.getStrataStatus", {});
      last = st.result && typeof st.result === "object" ? st.result : undefined;
      if (last) lastStrataFullStatus = { ...last };
      if (!st.result?.operationInProgress) {
        idle = true;
        break;
      }
    } catch {
      // Transient RPC blip — keep trying; do not drop a pending offer.
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!idle) {
    // Job still running or status uncertain — keep poll; do not drop pending.
    if (!strataJobPollTimer && llmTab === "local") {
      refreshLocalForStrata();
    }
    return;
  }
  lastStrataStatusPatch = null;
  if (strataJobPollTimer) {
    clearInterval(strataJobPollTimer);
    strataJobPollTimer = null;
  }
  refreshLocalForStrata();
  if (last) noteStrataChatSig(last);
  if (last?.providerSelected === true && last?.phase !== "error") {
    void notifyLocalEngineReady(t("models.engineStrataShort"));
  }
}

/**
 * Status pill copy for Strata (shared by full render + in-place poll patch).
 * @param {Record<string, unknown>} st
 */
function strataStatusPillText(st) {
  if (!st || typeof st !== "object") return t("models.strataNotInstalled");
  if (st.phase === "error") return t("models.strataError");
  if (st.operationInProgress) {
    if (st.phase === "installing-cli") return t("models.strataInstalling");
    const dl = st.download && typeof st.download === "object" ? st.download : null;
    if (dl?.phase === "preparing") return t("models.strataPreparing");
    if (dl?.phase === "fallback") {
      const src =
        typeof dl.source === "string" && dl.source.trim() ? dl.source.trim() : "Hugging Face";
      return t("models.strataFallingBack", { source: src });
    }
    if (dl?.phase === "finalizing") return t("models.strataFinalizing");
    if (st.phase === "downloading-model") {
      const frac = dl && typeof dl.fraction === "number" ? dl.fraction : undefined;
      if (typeof frac === "number") {
        return t("models.strataDownloadingPct", {
          pct: String(Math.round(Math.min(0.98, frac) * 100)),
        });
      }
      return t("models.strataDownloading");
    }
    if (st.phase === "starting") return t("models.strataStarting");
    return t("app.working");
  }
  // Summary shows engineInUse / Serving when selected or awaiting Start — body pill is runtime only.
  if (st.running) {
    if (st.sleeping) return t("models.strataSleeping");
    if (st.providerSelected) return t("models.strataInUse");
    return t("models.strataRunningIdle");
  }
  if (st.cliInstalled) {
    return st.packReady ? t("models.strataReady") : t("models.strataCliInstalled");
  }
  return t("models.strataNotInstalled");
}

/** Label + hint + bar state for in-row Strata pack progress. */
function strataPackProgressLabel(st) {
  const dl = st?.download && typeof st.download === "object" ? st.download : {};
  const frac = typeof dl.fraction === "number" ? dl.fraction : null;
  const pct =
    frac != null && Number.isFinite(frac)
      ? Math.min(98, Math.round(Math.min(0.98, frac) * 100))
      : null;
  const source =
    typeof dl.source === "string" && dl.source.trim() ? dl.source.trim() : "";
  const withSource = (label) => (source ? `${label} · ${source}` : label);
  if (st?.phase === "starting" || dl.phase === "starting") {
    return {
      label: t("models.strataStarting"),
      hint: t("models.strataStartingHint"),
      pct: null,
    };
  }
  if (dl.phase === "fallback") {
    return {
      label: t("models.strataFallingBack", {
        source: source || "Hugging Face",
      }),
      hint: t("models.strataFallingBackHint"),
      pct: null,
    };
  }
  if (dl.phase === "finalizing") {
    return {
      label: withSource(t("models.strataFinalizing")),
      hint: t("models.strataFinalizingHint"),
      pct: null,
    };
  }
  if (dl.phase === "preparing") {
    return {
      label: withSource(t("models.strataPreparing")),
      hint: t("models.strataPreparingHint"),
      pct: null,
    };
  }
  if (pct != null) {
    return {
      label: withSource(t("models.strataDownloadingPct", { pct: String(pct) })),
      hint: t("models.strataDownloadingHint"),
      pct,
    };
  }
  return {
    label: withSource(t("models.strataDownloading")),
    hint: t("models.strataDownloadingHint"),
    pct: null,
  };
}

/**
 * In-row pack download/start progress (GGUF-style bar on the family row).
 * @param {Record<string, unknown>} st
 */
function strataPackProgressHtml(st) {
  const { label, hint, pct } = strataPackProgressLabel(st);
  const fillClass = pct == null ? "le-dl-bar-fill indeterminate" : "le-dl-bar-fill";
  return `<div class="le-dl le-strata-dl" data-strata-progress="1">
    <div class="le-dl-meta">${escapeHtml(label)}</div>
    <div class="le-dl-hint muted">${escapeHtml(hint)}</div>
    <div class="le-dl-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"${
      pct != null ? ` aria-valuenow="${pct}"` : ""
    }>
      <div class="${fillClass}" style="width:${pct != null ? pct : 30}%"></div>
    </div>
    <div class="le-dl-actions">
      <button type="button" class="secondary" data-strata-cancel>${escapeHtml(t("models.strataCancel"))}</button>
    </div>
  </div>`;
}

/** Short next-step line under the Strata action row. */
function strataActionHintText(st) {
  const action = strataPrimaryAction(st);
  switch (action) {
    case "install":
      return t("models.strataHintInstall");
    case "starting":
      return t("models.strataHintStarting");
    case "stop":
      return t("models.strataHintStop");
    case "start":
      if (st?.running && !st.providerSelected) {
        return t("models.strataHintStartWarm");
      }
      if (st?.providerSelected && !st?.running) {
        return t("models.strataHintStartRestart");
      }
      return t("models.strataHintStart");
    case "busy":
      if (st?.phase === "installing-cli") return t("models.strataHintInstalling");
      if (st?.phase === "downloading-model") return t("models.strataHintDownloading");
      return t("models.strataHintWorking");
    default:
      return st?.borrowed ? t("models.strataHintBorrowed") : "";
  }
}

/**
 * @param {Record<string, unknown>} st
 */
function strataStartVisible(st) {
  const a = strataPrimaryAction(st);
  return a === "start" || a === "starting";
}

function strataStopVisible(st) {
  return strataPrimaryAction(st) === "stop";
}

function strataStatusForActions(st) {
  return mergeStrataStatusForActions(st, lastStrataFullStatus);
}

/**
 * @param {Record<string, unknown>} st
 */
function patchStrataActionButtons(st) {
  const merged = strataStatusForActions(st);
  const action = strataPrimaryAction(merged);
  const startBtn = document.getElementById("le-strata-start");
  const stopBtn = document.getElementById("le-strata-stop");
  const uninstallBtn = document.getElementById("le-strata-uninstall");
  const installBtn = document.getElementById("le-strata-install");
  const showStart = action === "start" || action === "starting";
  if (installBtn) {
    installBtn.hidden = !strataInstallVisible(merged);
  }
  if (startBtn) {
    startBtn.textContent =
      action === "starting" ? t("models.strataStarting") : t("models.strataStart");
    startBtn.hidden = !showStart;
    startBtn.disabled = action === "starting";
  }
  if (stopBtn) {
    stopBtn.hidden = action !== "stop";
    if (stopBtn.textContent !== t("models.strataStop")) {
      stopBtn.textContent = t("models.strataStop");
    }
  }
  if (uninstallBtn) {
    uninstallBtn.hidden = !strataUninstallVisible(merged);
  }
  const hintEl = document.getElementById("le-strata-action-hint");
  if (hintEl) {
    const hint = strataActionHintText(merged);
    hintEl.textContent = hint;
    hintEl.hidden = !hint;
  }
}

/**
 * @param {Record<string, unknown>} st
 */
function patchStrataSummaryHeadPill(st) {
  const card = document.getElementById("le-strata-card");
  if (!card) return;
  const summary = card.querySelector("summary");
  if (!summary) return;
  let headPill = summary.querySelector(".status-pill");
  const inUse = strataSummaryInUse(st);
  const busy = st.operationInProgress === true;
  const awaiting = strataServingAwaitingSelect(st);
  if (inUse) {
    const text = t("models.engineInUse");
    if (headPill) {
      headPill.className = "status-pill ok";
      headPill.textContent = text;
    } else {
      summary.insertAdjacentHTML(
        "beforeend",
        `<span class="status-pill ok">${escapeHtml(text)}</span>`,
      );
    }
  } else if (busy) {
    const text = strataStatusPillText(st);
    if (headPill) {
      headPill.className = "status-pill";
      headPill.textContent = text;
    } else {
      summary.insertAdjacentHTML(
        "beforeend",
        `<span class="status-pill">${escapeHtml(text)}</span>`,
      );
    }
  } else if (awaiting) {
    const text = t("models.strataRunningIdle");
    if (headPill) {
      headPill.className = "status-pill";
      headPill.textContent = text;
    } else {
      summary.insertAdjacentHTML(
        "beforeend",
        `<span class="status-pill">${escapeHtml(text)}</span>`,
      );
    }
  } else if (headPill) {
    headPill.remove();
  }
}

/**
 * Update Strata status UI without rebuilding the Local Model page (avoids flash).
 * @param {Record<string, unknown>} st
 * @returns {boolean} true if the card was found and patched
 */
function patchStrataStatusDom(st) {
  const card = document.getElementById("le-strata-card");
  if (!card || !st) return false;
  if (
    card instanceof HTMLDetailsElement &&
    (st.operationInProgress || strataServingAwaitingSelect(st))
  ) {
    card.open = true;
  }
  // Focus Strata while a job runs — collapse competing engine UIs.
  if (st.operationInProgress) {
    for (const id of ["local-engine-card", "le-ollama-card"]) {
      const other = document.getElementById(id);
      if (other instanceof HTMLDetailsElement) other.open = false;
    }
  }
  const pill = card.querySelector(".le-status-pills > .status-pill");
  if (pill) {
    const bad = st.phase === "error" || st.borrowed;
    const ok = !bad && st.running && !st.sleeping;
    pill.className = `status-pill${bad ? " bad" : ok ? " ok" : ""}`;
    pill.textContent = strataStatusPillText(st);
  }
  patchStrataSummaryHeadPill(st);
  const msg = document.getElementById("le-msg-strata");
  const dlPhase =
    st.download && typeof st.download === "object" ? st.download.phase : undefined;
  const packJob =
    st.operationInProgress &&
    (st.phase === "downloading-model" ||
      st.phase === "starting" ||
      dlPhase === "fallback" ||
      dlPhase === "finalizing" ||
      dlPhase === "preparing" ||
      dlPhase === "downloading-model" ||
      dlPhase === "starting");
  // CLI install still uses the footer msg; pack download progress lives on the row.
  if (msg && st.operationInProgress && st.phase === "installing-cli") {
    msg.innerHTML = `<p class="muted">${escapeHtml(strataStatusPillText(st))}</p>`;
  } else if (msg && packJob) {
    msg.innerHTML = "";
  }
  if (packJob) {
    const familyId =
      (typeof st.activeFamilyId === "string" && st.activeFamilyId) ||
      (st.download &&
      typeof st.download === "object" &&
      typeof st.download.familyId === "string"
        ? st.download.familyId
        : "");
    if (familyId) {
      const row = card.querySelector(
        `[data-strata-family="${CSS.escape(familyId)}"]`,
      );
      if (row) {
        row.classList.add("le-rec-row--busy");
        try {
          row.scrollIntoView({ block: "nearest", behavior: "smooth" });
        } catch {
          /* ignore */
        }
        let bar = row.querySelector("[data-strata-progress]");
        if (!bar) {
          row.querySelector(".le-rec-info")?.insertAdjacentHTML(
            "beforeend",
            strataPackProgressHtml(st),
          );
          bar = row.querySelector("[data-strata-progress]");
          row.querySelectorAll("[data-strata-cancel]").forEach((btn) => {
            btn.addEventListener("click", () => {
              void rpc("home.cancelStrataJob", {}, { timeoutMs: 120_000 }).then(() => {
                lastStrataStatusPatch = null;
                refreshLocalWhenStrataIdle();
              });
            });
          });
        } else {
          const { label, hint, pct } = strataPackProgressLabel(st);
          const meta = bar.querySelector(".le-dl-meta");
          if (meta) meta.textContent = label;
          let hintEl = bar.querySelector(".le-dl-hint");
          if (!hintEl) {
            hintEl = document.createElement("div");
            hintEl.className = "le-dl-hint muted";
            meta?.insertAdjacentElement("afterend", hintEl);
          }
          if (hintEl) hintEl.textContent = hint || "";
          const fill = bar.querySelector(".le-dl-bar-fill");
          if (fill) {
            fill.className =
              pct == null ? "le-dl-bar-fill indeterminate" : "le-dl-bar-fill";
            fill.style.width = `${pct != null ? pct : 30}%`;
          }
          const barEl = bar.querySelector(".le-dl-bar");
          if (barEl instanceof HTMLElement) {
            if (pct != null) barEl.setAttribute("aria-valuenow", String(pct));
            else barEl.removeAttribute("aria-valuenow");
          }
        }
      }
    }
  }
  if (st.lastError?.message) {
    let errEl = document.getElementById("le-strata-last-error");
    const text = t("models.strataLastError", { error: String(st.lastError.message) });
    if (errEl) {
      errEl.textContent = text;
    } else if (msg) {
      msg.insertAdjacentHTML(
        "beforebegin",
        `<p class="le-error" id="le-strata-last-error">${escapeHtml(text)}</p>`,
      );
    }
  }
  patchStrataActionButtons(st);
  noteStrataChatSig(strataStatusForActions(st));
  return true;
}

/** @type {"recommended" | "huggingface"} */
let localModelSubTab = "recommended";

/** @type {Map<string, { fileName: string, modelId?: string, status: string, bytesReceived: number, bytesTotal?: number, error?: string }>} */
const liveDownloads = new Map();

function rememberDownloadJob(job) {
  if (!job?.fileName) return;
  liveDownloads.set(job.fileName, {
    fileName: job.fileName,
    status: job.status || "downloading",
    bytesReceived: Number(job.bytesReceived) || 0,
    ...(typeof job.bytesTotal === "number" ? { bytesTotal: job.bytesTotal } : {}),
    ...(job.modelId ? { modelId: job.modelId } : {}),
    ...(job.error ? { error: job.error } : {}),
  });
  if (job.modelId) liveDownloads.set(`id:${job.modelId}`, liveDownloads.get(job.fileName));
}

function downloadJobFor(fileName, modelId) {
  if (fileName && liveDownloads.has(fileName)) return liveDownloads.get(fileName);
  if (modelId && liveDownloads.has(`id:${modelId}`)) return liveDownloads.get(`id:${modelId}`);
  return undefined;
}

function formatDlBytes(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return "";
  if (v >= 1024 ** 3) return `${Math.round((v / 1024 ** 3) * 10) / 10} GB`;
  if (v >= 1024 ** 2) return `${Math.round((v / 1024 ** 2) * 10) / 10} MB`;
  if (v >= 1024) return `${Math.round(v / 1024)} KB`;
  return `${Math.round(v)} B`;
}

function listLiveDownloadJobs() {
  /** @type {Map<string, { fileName: string, modelId?: string, status: string, bytesReceived: number, bytesTotal?: number, error?: string }>} */
  const byFile = new Map();
  for (const [key, job] of liveDownloads) {
    if (key.startsWith("id:") || !job?.fileName) continue;
    if (job.status !== "downloading" && job.status !== "paused" && job.status !== "failed") continue;
    byFile.set(job.fileName, job);
  }
  return [...byFile.values()];
}

function downloadProgressHtml(job, scope = "local") {
  if (!job || (job.status !== "downloading" && job.status !== "paused" && job.status !== "failed")) {
    return "";
  }
  const total = job.bytesTotal;
  const pct =
    total && total > 0
      ? Math.min(100, Math.round((job.bytesReceived / total) * 100))
      : null;
  const label =
    job.status === "paused"
      ? t("models.dlPaused")
      : job.status === "failed"
        ? t("models.dlFailed")
        : t("models.dlDownloading");
  const sizeLine = total
    ? `${formatDlBytes(job.bytesReceived)} / ${formatDlBytes(total)}`
    : formatDlBytes(job.bytesReceived) || "…";
  const action =
    job.status === "downloading"
      ? `<button type="button" class="secondary" data-dl-stop="${escapeHtml(job.fileName)}">${escapeHtml(t("models.dlStop"))}</button>`
      : `<button type="button" class="secondary" data-dl-resume="${escapeHtml(job.fileName)}">${escapeHtml(t("models.dlContinue"))}</button>`;
  const fillClass = pct == null ? "le-dl-bar-fill indeterminate" : "le-dl-bar-fill";
  return `<div class="le-dl" data-dl-scope="${escapeHtml(scope)}" data-dl-file="${escapeHtml(job.fileName)}">
    <div class="le-dl-meta muted">${escapeHtml(label)} · ${escapeHtml(sizeLine)}${pct != null ? ` · ${pct}%` : ""}</div>
    <div class="le-dl-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"${pct != null ? ` aria-valuenow="${pct}"` : ""}>
      <div class="${fillClass}" style="width:${pct != null ? pct : 30}%"></div>
    </div>
    <div class="le-dl-actions">${action}</div>
    ${job.status === "failed" && job.error ? `<p class="le-error">${escapeHtml(job.error)}</p>` : ""}
  </div>`;
}

function hasInlineDownloadProgress(fileName) {
  const nodes = document.querySelectorAll(`[data-dl-file="${CSS.escape(fileName)}"]`);
  for (const n of nodes) {
    // Bars inside the active-downloads strip don't count as in-row UI.
    if (!n.closest("#le-hf-active-dls")) return true;
  }
  return false;
}

/** Keep HuggingFace-tab progress visible even when search results are collapsed/cleared. */
function syncHfActiveDownloads() {
  const host = document.getElementById("le-hf-active-dls");
  if (!host) return;
  const jobs = listLiveDownloadJobs();
  // Prefer in-row / URL-slot bars; only list jobs that have no other mounted progress.
  const orphans = jobs.filter((j) => !hasInlineDownloadProgress(j.fileName));
  if (!orphans.length) {
    host.innerHTML = "";
    host.hidden = true;
    return;
  }
  host.hidden = false;
  host.innerHTML = `<h4>${escapeHtml(t("models.hfActiveDownloads"))}</h4>
    <ul class="le-hf-active-list">${orphans
      .map(
        (j) => `<li class="le-hf-active-item">
      <code class="le-hf-active-name">${escapeHtml(j.fileName)}</code>
      ${downloadProgressHtml(j)}
    </li>`,
      )
      .join("")}</ul>`;
  wireDownloadControls(host);
}

function patchDownloadProgressDom(job, scope = "local") {
  rememberDownloadJob(job);
  if (job.status === "completed") {
    liveDownloads.delete(job.fileName);
    if (job.modelId) liveDownloads.delete(`id:${job.modelId}`);
    document.querySelectorAll(`[data-dl-file="${CSS.escape(job.fileName)}"]`).forEach((el) => {
      el.remove();
    });
    syncHfActiveDownloads();
    const leMsg = document.getElementById(
      scope === "embed" ? "kb-embed-msg" : "le-msg-spawn",
    );
    if (leMsg) {
      leMsg.innerHTML = `<p class="muted">${escapeHtml(
        t(scope === "embed" ? "memory.embedDownloaded" : "models.downloaded", {
          file: job.fileName,
        }),
      )}</p>`;
    }
    // Full refresh shows installed GGUF; skip when on HuggingFace so search/URL UI stays put.
    if (scope === "embed" && llmTab === "memory" && isActiveLlmView()) {
      void showView("llm");
    } else if (
      llmTab === "local" &&
      localModelSubTab !== "huggingface" &&
      isActiveLlmView()
    ) {
      void showView("local");
    }
    return;
  }
  const nodes = document.querySelectorAll(`[data-dl-file="${CSS.escape(job.fileName)}"]`);
  if (nodes.length === 0) {
    syncHfActiveDownloads();
    wireDownloadControls(document.getElementById("local-engine-card"));
    wireDownloadControls(document.getElementById("kb-embed-card"));
    return;
  }
  nodes.forEach((el) => {
    const sc = el.getAttribute("data-dl-scope") || scope;
    el.outerHTML = downloadProgressHtml(job, sc);
  });
  wireDownloadControls(document.getElementById("local-engine-card"));
  wireDownloadControls(document.getElementById("kb-embed-card"));
  syncHfActiveDownloads();
}

function downloadErrorMsgEl(scope) {
  return document.getElementById(scope === "embed" ? "kb-embed-msg" : "le-msg");
}

function wireDownloadControls(root) {
  if (!root) return;
  root.querySelectorAll("[data-dl-stop]").forEach((btn) => {
    if (btn.dataset.wired === "1") return;
    btn.dataset.wired = "1";
    btn.addEventListener("click", async () => {
      const fileName = btn.getAttribute("data-dl-stop");
      if (!fileName) return;
      const scope =
        btn.closest("[data-dl-scope]")?.getAttribute("data-dl-scope") || "local";
      const method =
        scope === "embed"
          ? "home.cancelEmbedModelDownload"
          : "home.cancelLocalModelDownload";
      const ans = await rpc(method, { fileName });
      if (!ans.error && ans.result) patchDownloadProgressDom(ans.result, scope);
      else if (ans.error) {
        const msg = downloadErrorMsgEl(scope);
        if (msg) msg.innerHTML = `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`;
      }
    });
  });
  root.querySelectorAll("[data-dl-resume]").forEach((btn) => {
    if (btn.dataset.wired === "1") return;
    btn.dataset.wired = "1";
    btn.addEventListener("click", async () => {
      const fileName = btn.getAttribute("data-dl-resume");
      if (!fileName) return;
      const scope =
        btn.closest("[data-dl-scope]")?.getAttribute("data-dl-scope") || "local";
      const method =
        scope === "embed"
          ? "home.resumeEmbedModelDownload"
          : "home.resumeLocalModelDownload";
      const ans = await rpc(method, { fileName });
      if (!ans.error && ans.result) patchDownloadProgressDom(ans.result, scope);
      else if (ans.error) {
        const msg = downloadErrorMsgEl(scope);
        if (msg) msg.innerHTML = `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`;
      }
    });
  });
}

/** @type {"pairing" | "channels" | "homeassistant" | "mqtt"} */
let connectionsTab = "pairing";

/** Draft for HA form so re-renders do not wipe what the user typed. */
let haConfigDraft = { baseUrl: "", accessToken: "" };

/** Draft for MQTT form (same auto-save pattern as HA). */
let mqttConfigDraft = { brokerUrl: "", username: "", password: "" };

/** Drafts for Chat IM bots (Connections → Channels). Keys are secret/config field names. */
const chatBotDrafts = {
  telegram: { channelAccount: "default", botToken: "", apiBase: "" },
  discord: { channelAccount: "default", botToken: "", apiBase: "" },
  slack: { channelAccount: "default", botToken: "", appToken: "", apiBase: "" },
  feishu: { channelAccount: "default", appId: "", appSecret: "", apiBase: "" },
  dingtalk: { channelAccount: "default", clientId: "", clientSecret: "", apiBase: "", streamUrl: "" },
  wecom: {
    channelAccount: "default",
    corpId: "",
    secret: "",
    agentId: "",
    openKfid: "",
    apiBase: "",
    syncPath: "",
  },
};

/** First-party Chat bots (Design §5.0) — UI catalog. */
const CHAT_BOTS = [
  {
    id: "telegram",
    titleKey: "channels.connectTitle",
    bodyKey: "channels.connectBody",
    hintKey: "channels.telegramHint",
    doc: "docs/telegram-demo-setup.md",
    secrets: [{ name: "botToken", labelKey: "channels.botToken" }],
    advanced: [
      { name: "channelAccount", labelKey: "channels.channelAccount" },
      { name: "apiBase", labelKey: "channels.apiBase", placeholder: "https://api.telegram.org" },
    ],
  },
  {
    id: "discord",
    titleKey: "channels.discordConnectTitle",
    bodyKey: "channels.discordConnectBody",
    hintKey: "channels.discordHint",
    doc: "docs/discord-setup.md",
    secrets: [{ name: "botToken", labelKey: "channels.botToken" }],
    advanced: [
      { name: "channelAccount", labelKey: "channels.channelAccount" },
      { name: "apiBase", labelKey: "channels.apiBase", placeholder: "https://discord.com/api/v10" },
    ],
  },
  {
    id: "slack",
    titleKey: "channels.slackConnectTitle",
    bodyKey: "channels.slackConnectBody",
    hintKey: "channels.slackHint",
    doc: "docs/slack-setup.md",
    secrets: [
      { name: "botToken", labelKey: "channels.botToken" },
      { name: "appToken", labelKey: "channels.appToken" },
    ],
    advanced: [
      { name: "channelAccount", labelKey: "channels.channelAccount" },
      { name: "apiBase", labelKey: "channels.apiBase", placeholder: "https://slack.com/api" },
    ],
  },
  {
    id: "feishu",
    titleKey: "channels.feishuConnectTitle",
    bodyKey: "channels.feishuConnectBody",
    hintKey: "channels.feishuHint",
    doc: "docs/feishu-setup.md",
    secrets: [
      { name: "appId", labelKey: "channels.appId" },
      { name: "appSecret", labelKey: "channels.appSecret" },
    ],
    advanced: [
      { name: "channelAccount", labelKey: "channels.channelAccount" },
      { name: "apiBase", labelKey: "channels.apiBase", placeholder: "https://open.feishu.cn" },
    ],
  },
  {
    id: "dingtalk",
    titleKey: "channels.dingtalkConnectTitle",
    bodyKey: "channels.dingtalkConnectBody",
    hintKey: "channels.dingtalkHint",
    doc: "docs/dingtalk-setup.md",
    secrets: [
      { name: "clientId", labelKey: "channels.clientId" },
      { name: "clientSecret", labelKey: "channels.clientSecret" },
    ],
    advanced: [
      { name: "channelAccount", labelKey: "channels.channelAccount" },
      { name: "apiBase", labelKey: "channels.apiBase", placeholder: "https://api.dingtalk.com" },
      { name: "streamUrl", labelKey: "channels.streamUrl", placeholder: "wss://…" },
    ],
  },
  {
    id: "wecom",
    titleKey: "channels.wecomConnectTitle",
    bodyKey: "channels.wecomConnectBody",
    hintKey: "channels.wecomHint",
    doc: "docs/wecom-setup.md",
    secrets: [
      { name: "corpId", labelKey: "channels.corpId" },
      { name: "secret", labelKey: "channels.wecomSecret" },
    ],
    configFields: [
      { name: "agentId", labelKey: "channels.agentId", required: true },
      { name: "openKfid", labelKey: "channels.openKfid" },
    ],
    advanced: [
      { name: "channelAccount", labelKey: "channels.channelAccount" },
      { name: "apiBase", labelKey: "channels.apiBase", placeholder: "https://qyapi.weixin.qq.com" },
      { name: "syncPath", labelKey: "channels.syncPath", placeholder: "/cgi-bin/kf/sync_msg" },
    ],
  },
];

/** @deprecated kept for any leftover refs — prefer chatBotDrafts.telegram */
let tgConfigDraft = chatBotDrafts.telegram;
let discordConfigDraft = chatBotDrafts.discord;

/** Skills view is skill-packs only (no inner tabs). */
/** @type {"skills"} */
let automationTab = "skills";

/** @type {"profiles" | "files" | "health" | "machine"} */
let systemTab = "profiles";

const PRESENCE_CLASSES = new Set(["lock", "alarm", "camera", "presence"]);
/** Safety / never-unattended grant refuse (Design §5.7.2). */
const SAFETY_GRANT_CLASSES = new Set([
  "lock",
  "alarm",
  "camera",
  "presence",
  "garage",
  "gate",
  "valve",
]);
const GRANTABLE_ACTUATE_CLASSES = new Set(["light", "switch", "other"]);
const OBJECT_CLASSES = [
  "light",
  "switch",
  "sensor",
  "climate",
  "lock",
  "garage",
  "gate",
  "valve",
  "alarm",
  "camera",
  "presence",
  "other",
];

/** Friendly device-type label (falls back to raw class id). */
function objectClassLabel(cls) {
  const key = `smarthome.class.${cls}`;
  const label = t(key);
  return label === key ? cls : label;
}

/**
 * Top-of-tab info card (Skills / Workflows style): what it is + what it can do.
 * @param {{
 *   titleKey: string,
 *   whatKey: string,
 *   canKey: string,
 *   bulletKeys?: string[],
 *   id?: string,
 * }} opts
 */
function automationHowtoHtml(opts) {
  const bullets = (opts.bulletKeys || [])
    .map((k) => `<li>${escapeHtml(t(k))}</li>`)
    .join("");
  const idAttr = opts.id ? ` id="${escapeHtml(opts.id)}"` : "";
  return `<section class="card skill-source automation-howto"${idAttr}>
    <h3>${escapeHtml(t(opts.titleKey))}</h3>
    <p class="muted">${escapeHtml(t(opts.whatKey))}</p>
    <p class="muted">${escapeHtml(t(opts.canKey))}</p>
    ${
      bullets
        ? `<ul class="automation-howto-list muted">${bullets}</ul>`
        : ""
    }
  </section>`;
}

/**
 * Bound HA objects that may receive create-time On/Off unattended grants.
 * @param {unknown[]} sources
 * @param {string} accountId
 */
function grantableActuateObjects(sources, accountId) {
  return (Array.isArray(sources) ? sources : []).filter((s) => {
    if (!s || s.bound !== true || s.accountId !== accountId || !s.sourceId) return false;
    const ch = String(s.channel || "").toLowerCase();
    if (ch && ch !== "ha" && ch !== "homeassistant" && ch !== "demo-ha") return false;
    const cls = String(s.class || "other");
    if (SAFETY_GRANT_CLASSES.has(cls) || s.neverUnattended === true) return false;
    if (!GRANTABLE_ACTUATE_CLASSES.has(cls) && cls !== "other") {
      // Prefer light/switch; allow unknown "other" if sourceId looks like light./switch.
      const sid = String(s.sourceId);
      if (!sid.startsWith("light.") && !sid.startsWith("switch.")) return false;
    }
    return true;
  });
}

/** @param {{ sourceId?: string, channel?: string, class?: string }} obj */
function objectHandleId(obj) {
  const sid = String(obj.sourceId || "").trim();
  let ch = String(obj.channel || "homeassistant").trim() || "homeassistant";
  // Registry / resolveBoundHandle use `homeassistant` (demo-ha plugin id aliases).
  if (ch === "ha" || ch === "demo-ha") ch = "homeassistant";
  return `${ch}:${sid}`;
}

/** @param {{ sourceId?: string, class?: string }} obj */
function haDomainForObject(obj) {
  const sid = String(obj.sourceId || "");
  const i = sid.indexOf(".");
  if (i > 0) return sid.slice(0, i);
  const cls = String(obj.class || "");
  if (cls === "light" || cls === "switch") return cls;
  return "light";
}

/**
 * Create-time unattended grant panel HTML.
 * @param {unknown[]} grantable
 * @param {{ titleKey?: string, hintKey?: string }} [opts]
 */
function unattendedGrantPanelHtml(grantable, opts = {}) {
  const titleKey = opts.titleKey || "scenes.unattendedTitle";
  const hintKey = opts.hintKey || "scenes.unattendedHint";
  if (!grantable.length) {
    return `<div class="scene-unattended card" id="scene-unattended-wrap">
      <h4>${escapeHtml(t(titleKey))}</h4>
      <p class="muted">${escapeHtml(t(hintKey))}</p>
      <p class="muted">${escapeHtml(t("scenes.unattendedNone"))}</p>
    </div>`;
  }
  const rows = grantable
    .map((s) => {
      const oid = objectHandleId(s);
      const label = String(s.displayName || s.sourceId || oid);
      return `<li class="scene-unattended-row">
        <span class="scene-unattended-name">${escapeHtml(label)}</span>
        <label class="scene-unattended-opt"><input type="checkbox" name="grantOn" value="${escapeHtml(oid)}" /> ${escapeHtml(t("scenes.unattendedOn"))}</label>
        <label class="scene-unattended-opt"><input type="checkbox" name="grantOff" value="${escapeHtml(oid)}" /> ${escapeHtml(t("scenes.unattendedOff"))}</label>
      </li>`;
    })
    .join("");
  return `<div class="scene-unattended card" id="scene-unattended-wrap">
    <h4>${escapeHtml(t(titleKey))}</h4>
    <p class="muted">${escapeHtml(t(hintKey))}</p>
    <ul class="scene-unattended-list">${rows}</ul>
  </div>`;
}

/**
 * @param {FormData} fd
 * @param {unknown[]} grantable
 * @returns {Array<{ tool: string, objectId: string, domain: string, service: string }>}
 */
function collectUnattendedGrantsFromForm(fd, grantable) {
  const byId = new Map(grantable.map((s) => [objectHandleId(s), s]));
  /** @type {Array<{ tool: string, objectId: string, domain: string, service: string }>} */
  const out = [];
  for (const oid of fd.getAll("grantOn").map(String)) {
    const s = byId.get(oid);
    if (!s) continue;
    const domain = haDomainForObject(s);
    out.push({ tool: "ha_call_service", objectId: oid, domain, service: "turn_on" });
  }
  for (const oid of fd.getAll("grantOff").map(String)) {
    const s = byId.get(oid);
    if (!s) continue;
    const domain = haDomainForObject(s);
    out.push({ tool: "ha_call_service", objectId: oid, domain, service: "turn_off" });
  }
  return out;
}

/**
 * Channel-scoped device bind / flags (Connections → HA | MQTT).
 * Actuation journal stays daemon-side (`home.listActuations`); not shown on this family UI.
 * @param {{ channel: "homeassistant" | "mqtt", aid: string | null }} opts
 * @returns {Promise<{ html: string, wire: (root: Element) => void }>}
 */
async function sourceBindingPanel(opts) {
  const channel = opts.channel;
  const aid = opts.aid;
  const sourcesBody = await rpc("home.listSources", {});
  const sources = (sourcesBody.result?.sources || []).filter((s) => s.channel === channel);
  const unbound = sources.filter((s) => !s.bound || s.accountId == null);
  const bound = sources.filter((s) => s.bound && s.accountId);
  const classOpts = OBJECT_CLASSES.map(
    (c) => `<option value="${c}">${escapeHtml(objectClassLabel(c))}</option>`,
  ).join("");
  const unboundCards = unbound.length
    ? `<ul class="bind-home-list">${unbound
        .map(
          (s) => `<li class="bind-home-row" data-ch="${escapeHtml(s.channel)}" data-ca="${escapeHtml(s.channelAccount)}" data-sid="${escapeHtml(s.sourceId)}" data-cls="${escapeHtml(s.class || "other")}" data-name="${escapeHtml(s.displayName || s.sourceId)}">
            <div class="bind-home-main">
              <span class="bind-home-name">${escapeHtml(s.displayName || s.sourceId)}</span>
              <span class="bind-home-type">${escapeHtml(objectClassLabel(s.class || "other"))}</span>
            </div>
            <button type="button" class="secondary bind-home-action" data-fill-bind>${escapeHtml(t("smarthome.fillBind"))}</button>
          </li>`,
        )
        .join("")}</ul>`
    : "";
  const boundCards = bound.length
    ? `<ul class="bind-home-list">${bound
        .map((s) => {
          const lockedAsk = PRESENCE_CLASSES.has(s.class);
          const askOn = lockedAsk || s.neverUnattended;
          return `<li class="bind-home-row">
            <div class="bind-home-main">
              <span class="bind-home-name">${escapeHtml(s.displayName || s.sourceId)}</span>
              <span class="bind-home-type">${escapeHtml(objectClassLabel(s.class))}</span>
            </div>
            <label class="check-row bind-home-ask${lockedAsk ? " is-locked" : ""}">
              <input type="checkbox" data-nu-check="${escapeHtml(s.channel)}" data-ca="${escapeHtml(s.channelAccount)}" data-sid="${escapeHtml(s.sourceId)}" data-cls="${escapeHtml(s.class)}" ${askOn ? "checked" : ""} ${lockedAsk ? "disabled" : ""} />
              <span>${escapeHtml(t("smarthome.alwaysAskShort"))}</span>
            </label>
            <button type="button" class="secondary bind-home-action" data-unbind-src="${escapeHtml(s.channel)}" data-ca="${escapeHtml(s.channelAccount)}" data-sid="${escapeHtml(s.sourceId)}">${escapeHtml(t("smarthome.unbind"))}</button>
          </li>`;
        })
        .join("")}</ul>`
    : "";
  const mqttAllow =
    channel === "mqtt"
      ? `<details class="bind-advanced">
          <summary class="muted">${escapeHtml(t("smarthome.mqttAllowSummary"))}</summary>
          <label>${escapeHtml(t("smarthome.mqttAllow"))}
            <input name="allow" placeholder="${escapeHtml(t("smarthome.mqttAllowPlaceholder"))}" />
          </label>
          <p class="muted">${escapeHtml(t("smarthome.mqttAllowHint"))}</p>
        </details>`
      : "";
  const html = `
    <section class="source-binding-panel" data-bind-channel="${escapeHtml(channel)}" aria-labelledby="bind-objects-title">
      <h3 id="bind-objects-title">${escapeHtml(t("smarthome.objectsTitle"))}</h3>
      <p class="muted">${escapeHtml(t("smarthome.hint"))}</p>
      <h4>${escapeHtml(t("smarthome.unbound"))}</h4>
      ${unboundCards || `<p class="muted bind-home-empty">${escapeHtml(t("smarthome.noneUnbound"))}</p>`}
      <form id="bind-form" class="card">
        <h4>${escapeHtml(t("smarthome.bindObject"))}</h4>
        <p id="sh-picked" class="bind-picked muted">${escapeHtml(t("smarthome.pickHint"))}</p>
        <input type="hidden" name="channel" id="sh-channel" value="${escapeHtml(channel)}" />
        <input type="hidden" name="channelAccount" id="sh-ca" value="default" />
        <input type="hidden" name="sourceId" id="sh-sid" value="" />
        <label>${escapeHtml(t("smarthome.class"))}
          <select name="class" id="sh-class">${classOpts}</select>
        </label>
        <label class="check-row">
          <input type="checkbox" name="neverUnattended" id="sh-nu" />
          <span>${escapeHtml(t("smarthome.neverUnattended"))}</span>
        </label>
        <p class="muted">${escapeHtml(t("smarthome.neverUnattendedHint"))}</p>
        ${mqttAllow}
        <button type="submit">${escapeHtml(t("smarthome.bindAction"))}</button>
        <details class="bind-advanced">
          <summary class="muted">${escapeHtml(t("smarthome.advancedManual"))}</summary>
          <p class="muted">${escapeHtml(t("smarthome.advancedManualHint"))}</p>
          <label>${escapeHtml(t("smarthome.sourceIdManual"))}
            <input type="text" id="sh-sid-manual" autocomplete="off" placeholder="${escapeHtml(
              channel === "mqtt" ? "home/lamp/set" : "light.living_room",
            )}" />
          </label>
        </details>
      </form>
      <h4>${escapeHtml(t("smarthome.bound"))}</h4>
      ${boundCards || `<p class="muted bind-home-empty">${escapeHtml(t("smarthome.noneBound"))}</p>`}
    </section>`;
  const refreshView = () => showView(channel);
  const wire = (root) => {
    const pickedEl = document.getElementById("sh-picked");
    const setPicked = (name, sourceId) => {
      if (!pickedEl) return;
      if (!sourceId) {
        pickedEl.textContent = t("smarthome.pickHint");
        pickedEl.classList.add("muted");
        return;
      }
      pickedEl.classList.remove("muted");
      pickedEl.innerHTML = `<strong>${escapeHtml(t("smarthome.picked", { name: name || sourceId }))}</strong><br/><code class="muted">${escapeHtml(sourceId)}</code>`;
    };
    const syncNuForClass = () => {
      const cls = document.getElementById("sh-class")?.value || "";
      const nu = document.getElementById("sh-nu");
      if (!nu) return;
      if (PRESENCE_CLASSES.has(cls)) {
        nu.checked = true;
        nu.disabled = true;
      } else {
        nu.disabled = false;
      }
    };
    document.getElementById("sh-class")?.addEventListener("change", syncNuForClass);
    document.getElementById("sh-sid-manual")?.addEventListener("input", (ev) => {
      const v = String(/** @type {HTMLInputElement} */ (ev.target).value || "").trim();
      const sid = document.getElementById("sh-sid");
      if (sid) sid.value = v;
      if (v) setPicked(v, v);
    });
    root.querySelectorAll("[data-fill-bind]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const row = btn.closest(".bind-home-row");
        const ch = document.getElementById("sh-channel");
        if (ch) ch.value = row?.dataset.ch || channel;
        const ca = document.getElementById("sh-ca");
        if (ca) ca.value = row?.dataset.ca || "default";
        const sid = document.getElementById("sh-sid");
        const sourceId = row?.dataset.sid || "";
        if (sid) sid.value = sourceId;
        const manual = document.getElementById("sh-sid-manual");
        if (manual) /** @type {HTMLInputElement} */ (manual).value = sourceId;
        const clsSel = document.getElementById("sh-class");
        if (clsSel && row?.dataset.cls) clsSel.value = row.dataset.cls;
        setPicked(row?.dataset.name || sourceId, sourceId);
        syncNuForClass();
        document.getElementById("bind-form")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    });
    document.getElementById("bind-form")?.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if (!aid) return;
      const fd = new FormData(ev.target);
      const cls = String(fd.get("class") || "other");
      const sourceId = String(fd.get("sourceId") || "").trim();
      if (!sourceId) {
        showToast(t("smarthome.needPick"), "err");
        return;
      }
      const allow = String(fd.get("allow") || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const ans = await rpc("home.setSourceBinding", {
        accountId: aid,
        channel: fd.get("channel") || channel,
        channelAccount: fd.get("channelAccount") || "default",
        sourceId,
        class: cls,
        neverUnattended: fd.get("neverUnattended") === "on" || PRESENCE_CLASSES.has(cls),
        ...(allow.length ? { actuationAllowList: allow } : {}),
      });
      if (ans.error) {
        showToast(errMsg(ans) || t("smarthome.bindFailed"), "err");
        root.insertAdjacentHTML("beforeend", pre(ans));
        return;
      }
      showToast(t("smarthome.bindOk"), "ok");
      await refreshView();
    });
    root.querySelectorAll("[data-nu-check]").forEach((box) => {
      box.addEventListener("change", async () => {
        if (!aid) return;
        const input = /** @type {HTMLInputElement} */ (box);
        const cls = input.getAttribute("data-cls") || "";
        // Locks / alarms / cameras / presence stay always-ask (Design §5.7.2).
        if (PRESENCE_CLASSES.has(cls)) {
          input.checked = true;
          return;
        }
        const want = input.checked;
        const ans = await rpc("home.setSourceBinding", {
          accountId: aid,
          channel: input.getAttribute("data-nu-check"),
          channelAccount: input.getAttribute("data-ca"),
          sourceId: input.getAttribute("data-sid"),
          class: cls,
          neverUnattended: want,
        });
        if (ans.error) {
          input.checked = !want;
          showToast(errMsg(ans), "err");
          return;
        }
        showToast(
          want ? t("smarthome.toggleNuOn") : t("smarthome.toggleNuOff"),
          "ok",
        );
      });
    });
    root.querySelectorAll("[data-unbind-src]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ans = await rpc("home.removeSourceBinding", {
          channel: btn.getAttribute("data-unbind-src"),
          channelAccount: btn.getAttribute("data-ca"),
          sourceId: btn.getAttribute("data-sid"),
        });
        if (ans.error) {
          showToast(errMsg(ans), "err");
          return;
        }
        await refreshView();
      });
    });
  };
  return { html, wire };
}

function isActuationApproval(a) {
  const tool = String(a?.tool || "");
  return (
    tool === "ha_call_service" ||
    tool === "mqtt_publish" ||
    Boolean(a?.objectId) ||
    a?.safetyClass === true
  );
}

function approvalCardHeadline(a) {
  const tool = typeof a?.tool === "string" ? a.tool.trim() : "";
  if (tool === "exec") return t("approvals.execTitle");
  if (tool === "http_fetch") return t("approvals.httpFetchTitle");
  if (tool === "write_file" || tool === "edit_file" || tool === "apply_patch") {
    return t("approvals.sandboxWriteTitle");
  }
  return tool || t("approvals.title");
}

function approvalCardBodyText(a) {
  const summary = typeof a?.summary === "string" ? a.summary.trim() : "";
  if (summary) return summary;
  const tool = typeof a?.tool === "string" ? a.tool : "";
  const digest = typeof a?.argsDigest === "string" ? a.argsDigest : "";
  if (tool === "exec") {
    return t("approvals.execDigestOnly", {
      digest: digest.length > 20 ? `${digest.slice(0, 12)}…${digest.slice(-8)}` : digest,
    });
  }
  if (digest && /^sha256:[a-f0-9]{64}$/i.test(digest)) {
    return t("approvals.digestOnly", {
      digest: `${digest.slice(0, 12)}…${digest.slice(-8)}`,
    });
  }
  return digest;
}

function approvalCardHtml(a) {
  const actuation = isActuationApproval(a);
  const label = actuation
    ? `<span class="badge">${escapeHtml(t("approvals.actuation"))}</span> `
    : "";
  const target = a.objectId
    ? `<div class="muted">${escapeHtml(t("approvals.object"))} <code>${escapeHtml(a.objectId)}</code>${
        a.desiredState ? ` → ${escapeHtml(a.desiredState)}` : ""
      }</div>`
    : "";
  return `<div class="chat-approval" data-id="${escapeHtml(a.id)}">
    <div class="chat-approval-head">
      ${label}<strong>${escapeHtml(approvalCardHeadline(a))}</strong>
      <span class="muted">${escapeHtml(a.risk || "")}${a.origin ? ` · ${escapeHtml(a.origin)}` : ""}</span>
    </div>
    <p class="chat-approval-summary">${escapeHtml(approvalCardBodyText(a))}</p>
    ${target}
    <div class="row">
      <button type="button" data-act="allow">${escapeHtml(t("app.allow"))}</button>
      <button type="button" class="secondary" data-act="deny">${escapeHtml(t("app.deny"))}</button>
    </div>
  </div>`;
}

/** Pending approvals for the open chat — kept so in-place log refreshes stay inline. */
/** @type {unknown[]} */
let chatPendingApprovals = [];

/**
 * Unarmed schedule proposal for the open chat (Confirm / Cancel card).
 * @type {{ proposalId: string, resolvedLocal: string, expiresAt?: string, message?: string, name?: string } | null}
 */
let chatPendingSchedule = null;

/** @type {Array<{ id: string, question: string, options?: Array<{ id: string, label: string, destructive?: boolean }>, selection?: string, multiline?: boolean, sessionId?: string, turnId?: string, expiresAt?: string, detail?: string }>} */
let chatPendingChoices = [];

/**
 * Attended session plan checklist (P2-E4) for the open chat.
 * @type {{ planId: string, phase: string, entries: Array<{ content: string, status: string, risk?: string }>, hopCount: number, hopBudget: number, needsWriteConfirm?: boolean } | null}
 */
let chatSessionPlan = null;

function sessionPlanChipHtml(plan) {
  if (!plan || plan.phase === "done") return "";
  const entries = Array.isArray(plan.entries) ? plan.entries : [];
  const done = entries.filter((e) => e.status === "completed" || e.status === "cancelled").length;
  const total = entries.length;
  const phase = String(plan.phase || "");
  const title = t("sessionPlan.progress", {
    done: String(done),
    total: String(total),
    hop: String(plan.hopCount ?? 0),
    budget: String(plan.hopBudget ?? 0),
  });
  const phaseLabel =
    phase === "awaiting_confirm"
      ? t("sessionPlan.phaseAwaiting")
      : phase === "executing"
        ? t("sessionPlan.phaseExecuting")
        : t("sessionPlan.phasePlanning");
  const rows = entries
    .slice(0, 8)
    .map((e) => {
      const mark =
        e.status === "completed" ? "✓" : e.status === "in_progress" ? "…" : e.status === "cancelled" ? "–" : "○";
      return `<li><span class="session-plan-mark">${mark}</span> ${escapeHtml(String(e.content || ""))}</li>`;
    })
    .join("");
  return `<div class="session-plan-chip" role="status" aria-label="${escapeHtml(title)}">
    <div class="session-plan-head"><strong>${escapeHtml(t("sessionPlan.title"))}</strong>
      <span class="badge">${escapeHtml(phaseLabel)}</span>
      <span class="muted">${escapeHtml(title)}</span></div>
    ${rows ? `<ul class="session-plan-list">${rows}</ul>` : ""}
  </div>`;
}

function choiceExpiryHint(expiresAt) {
  if (!expiresAt) return "";
  const ms = Date.parse(expiresAt) - Date.now();
  if (Number.isNaN(ms)) return "";
  if (ms <= 0) return t("choiceCard.expired");
  const mins = Math.max(1, Math.ceil(ms / 60_000));
  return t("choiceCard.expiresIn", { mins });
}

function choiceCardHtml(c) {
  if (!c || !c.id) return "";
  const selection =
    c.selection === "many" || c.selection === "text" || c.selection === "form"
      ? c.selection
      : "one";
  const q = escapeHtml(c.question || "");
  const expired = c.expiresAt && Date.parse(c.expiresAt) < Date.now();
  const expiry = choiceExpiryHint(c.expiresAt);
  const expiryHtml = expiry
    ? `<span class="badge chat-choice-expiry">${escapeHtml(expiry)}</span>`
    : "";
  // Do not echo detail (often the raw user line) — question is enough.
  if (expired) {
    return `<div class="chat-choice is-expired" data-choice-id="${escapeHtml(c.id)}">
      <div class="chat-choice-head"><strong>${q}</strong>${expiryHtml}</div>
      <p class="muted">${escapeHtml(t("choiceCard.expiredHint"))}</p>
    </div>`;
  }
  const cancelBtn = `<button type="button" class="secondary" data-act="cancel">${escapeHtml(t("choiceCard.cancel"))}</button>`;
  // §9.5i outbound_handoff — Open launches https (Universal Links may open native apps).
  if (c.purpose === "outbound_handoff" && c.openUrl) {
    const steps = Array.isArray(c.steps) ? c.steps : [];
    const stepsHtml = steps.length
      ? `<ol class="chat-choice-steps">${steps
          .map((s) => `<li>${escapeHtml(String(s))}</li>`)
          .join("")}</ol>`
      : "";
    const titleHtml = c.title
      ? `<p class="muted chat-choice-handoff-title">${escapeHtml(String(c.title))}</p>`
      : "";
    return `<div class="chat-choice" data-choice-id="${escapeHtml(c.id)}" data-selection="one" data-purpose="outbound_handoff" data-open-url="${escapeHtml(String(c.openUrl))}">
      <div class="chat-choice-head"><strong>${q}</strong>${expiryHtml}</div>
      ${titleHtml}
      ${stepsHtml}
      <p class="muted">${escapeHtml(t("choiceCard.handoffHint"))}</p>
      <div class="row chat-choice-btns">
        <button type="button" data-act="one" data-option-id="open">${escapeHtml(t("choiceCard.open"))}</button>
        ${cancelBtn}
      </div>
    </div>`;
  }
  if (selection === "form") {
    const fields = Array.isArray(c.fields) ? c.fields : [];
    const rows = fields
      .map((f) => {
        const fid = escapeHtml(f.id || "");
        const label = escapeHtml(f.label || f.id || "");
        const kind = f.kind || "text";
        const sensitive = f.sensitive === true || kind === "password" || kind === "otp";
        if (kind === "checkbox") {
          return `<label class="chat-choice-opt"><input type="checkbox" data-field-id="${fid}" /> <span>${label}</span></label>`;
        }
        if (kind === "select") {
          const opts = (f.options || [])
            .map(
              (o) =>
                `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label || o.value)}</option>`,
            )
            .join("");
          return `<label class="chat-choice-form-field"><span>${label}</span><select data-field-id="${fid}">${opts}</select></label>`;
        }
        if (kind === "file") {
          const accept = escapeHtml(f.accept || "");
          const req = f.required === true ? ` data-required="1"` : "";
          const multi = f.multiple === true ? ` data-multiple="1"` : "";
          return `<div class="chat-choice-form-field chat-choice-form-file"><span>${label}</span><div class="chat-choice-file-row"><input type="hidden" data-field-id="${fid}" data-kind="file" value=""${req}${multi} /><button type="button" class="secondary" data-act="pick-file" data-field-id="${fid}"${accept ? ` data-accept="${accept}"` : ""}${multi}>${escapeHtml(t("choiceCard.chooseFile"))}</button><button type="button" class="secondary" data-act="browse-jail" data-field-id="${fid}"${accept ? ` data-accept="${accept}"` : ""}${multi}>${escapeHtml(t("choiceCard.browseJail"))}</button><span class="muted chat-choice-file-name" data-file-name-for="${fid}">${escapeHtml(t("choiceCard.noFile"))}</span></div></div>`;
        }
        const inputType = sensitive ? "password" : kind === "textarea" ? null : "text";
        if (kind === "textarea") {
          return `<label class="chat-choice-form-field"><span>${label}</span><textarea data-field-id="${fid}" rows="3"></textarea></label>`;
        }
        return `<label class="chat-choice-form-field"><span>${label}</span><input type="${inputType}" data-field-id="${fid}" autocomplete="off" /></label>`;
      })
      .join("");
    return `<div class="chat-choice" data-choice-id="${escapeHtml(c.id)}" data-selection="form">
      <div class="chat-choice-head"><strong>${q}</strong>${expiryHtml}</div>
      <div class="chat-choice-form">${rows}</div>
      <div class="row">
        <button type="button" data-act="confirm">${escapeHtml(t("choiceCard.confirm"))}</button>
        ${cancelBtn}
      </div>
    </div>`;
  }
  if (selection === "text") {
    return `<div class="chat-choice" data-choice-id="${escapeHtml(c.id)}" data-selection="text">
      <div class="chat-choice-head"><strong>${q}</strong>${expiryHtml}</div>
      <textarea class="chat-choice-text" rows="3" placeholder="${escapeHtml(t("choiceCard.textPlaceholder"))}" aria-label="${q}"></textarea>
      <div class="row">
        <button type="button" data-act="confirm">${escapeHtml(t("choiceCard.confirm"))}</button>
        ${cancelBtn}
      </div>
    </div>`;
  }
  if (selection === "many") {
    const opts = (c.options || [])
      .map(
        (o) => `<label class="chat-choice-opt"><input type="checkbox" value="${escapeHtml(o.id)}" /> <span>${escapeHtml(o.label)}</span></label>`,
      )
      .join("");
    return `<div class="chat-choice" data-choice-id="${escapeHtml(c.id)}" data-selection="many">
      <div class="chat-choice-head"><strong>${q}</strong>${expiryHtml}</div>
      <div class="chat-choice-opts">${opts}</div>
      <div class="row">
        <button type="button" data-act="confirm">${escapeHtml(t("choiceCard.confirm"))}</button>
        ${cancelBtn}
      </div>
    </div>`;
  }
  const btns = (c.options || [])
    .map((o) => {
      const cls = o.destructive ? "danger" : "";
      return `<button type="button" class="${cls}" data-act="one" data-option-id="${escapeHtml(o.id)}">${escapeHtml(o.label)}</button>`;
    })
    .join("");
  return `<div class="chat-choice" data-choice-id="${escapeHtml(c.id)}" data-selection="one">
    <div class="chat-choice-head"><strong>${q}</strong>${expiryHtml}</div>
    <div class="row chat-choice-btns">${btns}${cancelBtn}</div>
  </div>`;
}

function scrollChoiceCardIntoView(root) {
  const el = root?.querySelector?.(".chat-choice:not(.is-expired)");
  if (el && typeof el.scrollIntoView === "function") {
    el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function bindChoiceCardActions(root, onDone) {
  root.querySelectorAll(".chat-choice").forEach((card) => {
    const choiceId = card.getAttribute("data-choice-id");
    if (!choiceId) return;
    if (card.classList.contains("is-expired")) return;
    const selection = card.getAttribute("data-selection") || "one";
    card.querySelectorAll("[data-act]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const aid = accountId();
        if (!aid) return;
        const act = btn.getAttribute("data-act");
        // §9.5g.3 / P2-J — upload into jail then stash sandbox-relative path.
        if (act === "pick-file" || act === "browse-jail") {
          const fid = btn.getAttribute("data-field-id");
          if (!fid) return;
          const multiple = btn.getAttribute("data-multiple") === "1";
          const esc =
            typeof CSS !== "undefined" && typeof CSS.escape === "function"
              ? CSS.escape(fid)
              : fid.replace(/"/g, '\\"');
          const setFileField = (uris, names) => {
            const hidden = card.querySelector(
              `input[data-field-id="${esc}"][data-kind="file"]`,
            );
            if (hidden && "value" in hidden) {
              /** @type {HTMLInputElement} */ (hidden).value = uris.join("\n");
            }
            const nameEl = card.querySelector(`[data-file-name-for="${esc}"]`);
            if (nameEl) {
              nameEl.textContent =
                names.length === 0
                  ? t("choiceCard.noFile")
                  : names.length === 1
                    ? names[0]
                    : t("choiceCard.filesChosen", { n: String(names.length) });
            }
          };
          if (act === "browse-jail") {
            btn.disabled = true;
            try {
              const paths = await browseJailFilesForForm({
                multiple,
                accept: btn.getAttribute("data-accept") || "",
              });
              if (paths.length) {
                setFileField(
                  paths,
                  paths.map((p) => p.split("/").pop() || p),
                );
              }
            } finally {
              btn.disabled = false;
            }
            return;
          }
          const accept = btn.getAttribute("data-accept") || "";
          const input = document.createElement("input");
          input.type = "file";
          if (accept) input.accept = accept;
          if (multiple) input.multiple = true;
          input.style.display = "none";
          document.body.appendChild(input);
          input.addEventListener("change", async () => {
            const files = input.files ? [...input.files] : [];
            input.remove();
            if (!files.length) return;
            if (!multiple && files.length > 1) {
              showToast(
                t("chat.attachTooMany", { n: String(CHAT_ATTACH_MAX_FILES) }),
                "err",
              );
              return;
            }
            if (files.length > CHAT_ATTACH_MAX_FILES) {
              showToast(
                t("chat.attachTooMany", { n: String(CHAT_ATTACH_MAX_FILES) }),
                "err",
              );
              return;
            }
            const take = multiple ? files : files.slice(0, 1);
            for (const file of take) {
              const pre = browserFormFilePreflight(file);
              if (!pre.ok) {
                showToast(pre.message, "err");
                return;
              }
              if (!matchesBrowserFormFileAccept(file.name, accept, file.type)) {
                showToast(t("choiceCard.fileTypeRefused", { name: file.name }), "err");
                return;
              }
            }
            btn.disabled = true;
            try {
              /** @type {string[]} */
              const uris = [];
              /** @type {string[]} */
              const names = [];
              for (const file of take) {
                const contentBase64 = await fileToBase64(file);
                const up = await rpc(
                  "home.uploadChatMedia",
                  {
                    accountId: aid,
                    fileName: file.name,
                    contentBase64,
                    mimeType: file.type || undefined,
                  },
                  { timeoutMs: 60_000 },
                );
                if (up.error) throw new Error(errMsg(up) || t("chat.attachUploadFailed"));
                const uri = String(up.result?.uri || "");
                if (!uri) throw new Error(t("chat.attachUploadFailed"));
                uris.push(uri);
                names.push(file.name);
              }
              setFileField(uris, names);
            } catch (e) {
              showToast(e instanceof Error ? e.message : t("choiceCard.failed"), "err");
            } finally {
              btn.disabled = false;
            }
          });
          input.click();
          return;
        }
        btn.disabled = true;
        /** @type {Record<string, unknown>} */
        const params = { accountId: aid, id: choiceId };
        if (act === "cancel") {
          params.cancel = true;
        } else if (selection === "one") {
          const oid = btn.getAttribute("data-option-id");
          if (!oid) {
            btn.disabled = false;
            return;
          }
          params.optionId = oid;
          if (
            card.getAttribute("data-purpose") === "outbound_handoff" &&
            oid === "open"
          ) {
            const openUrl = card.getAttribute("data-open-url") || "";
            // Parity with daemon assertHandoffOpenUrl (https + SSRF host refuse).
            if (isSafeHandoffOpenUrl(openUrl)) {
              try {
                window.open(openUrl, "_blank", "noopener,noreferrer");
              } catch {
                /* ignore */
              }
            }
          }
        } else if (selection === "many") {
          const ids = [...card.querySelectorAll('input[type="checkbox"]:checked')].map(
            (el) => /** @type {HTMLInputElement} */ (el).value,
          );
          if (!ids.length) {
            showToast(t("choiceCard.pickOne"), "err");
            btn.disabled = false;
            return;
          }
          params.optionIds = ids;
        } else if (selection === "form") {
          /** @type {Record<string, string | boolean>} */
          const fieldValues = {};
          let missingRequiredFile = false;
          card.querySelectorAll("[data-field-id]").forEach((el) => {
            const fid = el.getAttribute("data-field-id");
            if (!fid) return;
            if (el instanceof HTMLInputElement && el.type === "checkbox") {
              fieldValues[fid] = el.checked;
              return;
            }
            if (
              el instanceof HTMLInputElement &&
              el.getAttribute("data-kind") === "file"
            ) {
              const val = String(el.value ?? "").trim();
              if (val) fieldValues[fid] = val;
              else if (el.getAttribute("data-required") === "1") missingRequiredFile = true;
              return;
            }
            const val =
              el instanceof HTMLInputElement ||
              el instanceof HTMLTextAreaElement ||
              el instanceof HTMLSelectElement
                ? String(el.value ?? "").trim()
                : "";
            if (val) fieldValues[fid] = val;
          });
          if (missingRequiredFile || !Object.keys(fieldValues).length) {
            showToast(t("choiceCard.pickOne"), "err");
            btn.disabled = false;
            return;
          }
          params.fieldValues = fieldValues;
        } else {
          const ta = card.querySelector("textarea");
          const text = ta && "value" in ta ? String(ta.value).trim() : "";
          if (!text) {
            showToast(t("choiceCard.pickOne"), "err");
            btn.disabled = false;
            return;
          }
          params.text = text;
        }
        const ans = await rpc("home.answerChoice", params);
        if (ans.error) {
          showToast(errMsg(ans) || t("choiceCard.failed"), "err");
          btn.disabled = false;
          return;
        }
        chatPendingChoices = chatPendingChoices.filter((c) => c.id !== choiceId);
        const canceled = params.cancel === true || ans.result?.canceled === true;
        showToast(canceled ? t("choiceCard.canceledToast") : t("choiceCard.answeredToast"), "ok");
        await onDone();
      });
    });
  });
}

/** @type {ReturnType<typeof setTimeout> | null} */
let chatChoiceExpiryTimer = null;

function scheduleChoiceExpiryRefresh(sessionId) {
  if (chatChoiceExpiryTimer) {
    clearTimeout(chatChoiceExpiryTimer);
    chatChoiceExpiryTimer = null;
  }
  let soonest = Infinity;
  for (const c of chatPendingChoices) {
    const t = c?.expiresAt ? Date.parse(c.expiresAt) : NaN;
    if (!Number.isNaN(t) && t < soonest) soonest = t;
  }
  if (!Number.isFinite(soonest)) return;
  const delay = Math.max(250, soonest - Date.now() + 50);
  chatChoiceExpiryTimer = setTimeout(() => {
    chatChoiceExpiryTimer = null;
    void refreshChatPendingChoices(sessionId).then(() => {
      if (isChatSurface(activeView)) refreshOpenChatView();
    });
  }, delay);
}

async function refreshChatPendingChoices(sessionId) {
  const aid = accountId();
  if (!aid || !sessionId) {
    chatPendingChoices = [];
    if (chatChoiceExpiryTimer) {
      clearTimeout(chatChoiceExpiryTimer);
      chatChoiceExpiryTimer = null;
    }
    return;
  }
  const body = await rpc("home.listChoices", {
    accountId: aid,
    sessionId,
  }).catch(() => null);
  const rows = body?.result?.choices || body?.choices || [];
  chatPendingChoices = Array.isArray(rows) ? rows : [];
  scheduleChoiceExpiryRefresh(sessionId);
}

function scheduleCardHtml(p) {
  if (!p || !p.proposalId) return "";
  // TTL-expired proposals are hidden (also omitted from Histories → Not set).
  if (p.expiresAt && Date.parse(p.expiresAt) < Date.now()) return "";
  const when = escapeHtml(p.resolvedLocal || "");
  const msg = p.message || p.name
    ? `<p class="chat-schedule-msg">${escapeHtml(p.message || p.name || "")}</p>`
    : "";
  return `<div class="chat-schedule" data-proposal-id="${escapeHtml(p.proposalId)}">
    <div class="chat-schedule-head"><strong>${escapeHtml(t("scheduleCard.title"))}</strong></div>
    <p class="chat-schedule-when">${when}</p>
    ${msg}
    <div class="row">
      <button type="button" data-act="confirm">${escapeHtml(t("scheduleCard.confirm"))}</button>
      <button type="button" class="secondary" data-act="cancel">${escapeHtml(t("scheduleCard.cancel"))}</button>
    </div>
  </div>`;
}

function bindScheduleCardActions(root, onDone) {
  root.querySelectorAll(".chat-schedule [data-act]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const card = btn.closest("[data-proposal-id]");
      const proposalId = card?.dataset.proposalId;
      if (!proposalId) return;
      const aid = accountId();
      if (!aid) return;
      btn.disabled = true;
      if (btn.dataset.act === "confirm") {
        const ans = await rpc("home.confirmSchedule", { accountId: aid, proposalId });
        if (ans.error) {
          showToast(errMsg(ans) || t("scheduleCard.failed"), "err");
          btn.disabled = false;
          return;
        }
        showToast(t("scheduleCard.confirmedToast"), "ok");
      } else {
        const ans = await rpc("home.cancelScheduleProposal", { accountId: aid, proposalId });
        if (ans.error) {
          showToast(errMsg(ans) || t("scheduleCard.failed"), "err");
          btn.disabled = false;
          return;
        }
        showToast(t("scheduleCard.canceledToast"), "ok");
      }
      chatPendingSchedule = null;
      await onDone();
    });
  });
}

async function refreshChatPendingSchedule(sessionId) {
  const aid = accountId();
  if (!aid || !sessionId) {
    chatPendingSchedule = null;
    chatSessionPlan = null;
    return;
  }
  const body = await rpc("home.listSessions", { accountId: aid }).catch(() => null);
  const sessions = body?.result?.sessions || body?.sessions || [];
  const row = sessions.find((s) => s && s.sessionId === sessionId);
  chatPendingSchedule = row?.pendingSchedule || null;
  const sp = row?.sessionPlan;
  chatSessionPlan =
    sp && sp.phase && sp.phase !== "done"
      ? {
          planId: String(sp.planId || ""),
          phase: String(sp.phase || ""),
          entries: Array.isArray(sp.entries) ? sp.entries : [],
          hopCount: Number(sp.hopCount) || 0,
          hopBudget: Number(sp.hopBudget) || 0,
          needsWriteConfirm: sp.needsWriteConfirm === true,
        }
      : null;
}

/**
 * Schedules hub tab (sidebar Schedules): Chat · Jobs · Scenes ·
 * Household rules · Heartbeat · Histories (last).
 * @type {"chat" | "histories" | "jobs" | "scenes" | "standing" | "heartbeat"}
 */
let schedulesTab = "chat";

const SCHEDULES_HUB_TABS = new Set([
  "chat",
  "jobs",
  "scenes",
  "standing",
  "heartbeat",
  "histories",
]);

function schedulesHubTabsHtml() {
  if (!SCHEDULES_HUB_TABS.has(schedulesTab)) schedulesTab = "chat";
  const tab = (tabId, labelKey) =>
    `<button type="button" role="tab" class="page-tab${schedulesTab === tabId ? " active" : ""}" data-schedules-tab="${tabId}" aria-selected="${
      schedulesTab === tabId ? "true" : "false"
    }">${escapeHtml(t(labelKey))}</button>`;
  return `<div class="page-tabs schedules-hub-tabs" role="tablist" aria-label="${escapeHtml(t("schedulesChat.paneLabel"))}">
    ${tab("chat", "schedulesChat.tabChat")}
    ${tab("jobs", "jobs.title")}
    ${tab("scenes", "nav.scenes")}
    ${tab("standing", "nav.standing")}
    ${tab("heartbeat", "nav.heartbeat")}
    ${tab("histories", "schedulesChat.tabHistories")}
  </div>`;
}

function schedulesHubShell(panel) {
  return `<h2>${escapeHtml(t("nav.schedulesChat"))}</h2>${schedulesHubTabsHtml()}<div class="page-tab-panel schedules-hub-panel">${panel}</div>`;
}

function wireSchedulesHubTabs(root) {
  root.querySelectorAll("[data-schedules-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.getAttribute("data-schedules-tab");
      if (!next || !SCHEDULES_HUB_TABS.has(next)) return;
      if (next === schedulesTab) return;
      schedulesTab = /** @type {typeof schedulesTab} */ (next);
      void showView("schedulesChat");
    });
  });
}

function formatScheduleWhen(iso) {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return String(iso);
  }
}

function schedulesDismissedTitle(d) {
  const name = typeof d?.name === "string" ? d.name.trim() : "";
  if (name) return name;
  const msg = typeof d?.message === "string" ? d.message.trim() : "";
  if (msg) return msg;
  const local = typeof d?.resolvedLocal === "string" ? d.resolvedLocal.trim() : "";
  if (!local) return "—";
  if (/^cron\s/i.test(local)) return t("jobs.kindRepeating");
  return local;
}

function schedulesDismissedWhen(d) {
  const local = typeof d?.resolvedLocal === "string" ? d.resolvedLocal.trim() : "";
  if (!local || /^cron\s/i.test(local)) return "";
  return local;
}

/** History panel for Schedules chat (moved from Skills → Schedules). */
async function schedulesHistoriesPanelHtml(aid) {
  const [listed, receiptsBody] = await Promise.all([
    rpc("home.listSchedules", { accountId: aid }).catch(() => null),
    rpc("home.listScheduleReceipts", { accountId: aid, limit: 20 }).catch(() => null),
  ]);
  const dismissedRaw = Array.isArray(listed?.result?.dismissed)
    ? listed.result.dismissed
    : Array.isArray(listed?.dismissed)
      ? listed.dismissed
      : [];
  // Hide TTL-expired proposals — keep canceled (user-initiated) in Not set.
  const dismissed = dismissedRaw.filter((d) => d && d.status !== "expired");
  const receipts = receiptsBody?.error
    ? []
    : receiptsBody?.result?.receipts || receiptsBody?.receipts || [];
  const dismissedRows = dismissed
    .slice(0, 20)
    .map((d) => {
      const statusLabel = t("jobs.dismissedCanceled");
      const badgeClass = "sched-hist-badge is-canceled";
      const title = schedulesDismissedTitle(d);
      const whenLine = schedulesDismissedWhen(d);
      const closed = formatScheduleWhen(d.closedAt);
      return `<li class="sched-hist-row">
        <div class="sched-hist-row-top">
          <strong class="sched-hist-title">${escapeHtml(title)}</strong>
          <span class="${badgeClass}">${escapeHtml(statusLabel)}</span>
        </div>
        ${whenLine ? `<p class="sched-hist-meta">${escapeHtml(whenLine)}</p>` : ""}
        <p class="sched-hist-meta muted">${escapeHtml(t("schedulesChat.closedAt", { when: closed }))}</p>
      </li>`;
    })
    .join("");
  const receiptRows = receipts
    .slice(0, 20)
    .map((r) => {
      const when = formatScheduleWhen(r.finishedAt || r.startedAt);
      const status = String(r.execStatus || "").trim() || "—";
      const statusClass =
        status === "ok"
          ? "sched-hist-badge is-ok"
          : status === "error"
            ? "sched-hist-badge is-error"
            : "sched-hist-badge";
      const jobLabel = String(r.jobId || "").replace(/^job[_-]?/i, "") || "—";
      const delivery =
        r.deliveryStatus && r.deliveryStatus !== "none"
          ? `<p class="sched-hist-meta muted">${escapeHtml(String(r.deliveryStatus))}</p>`
          : "";
      const err = r.error
        ? `<p class="sched-hist-meta sched-hist-error">${escapeHtml(String(r.error))}</p>`
        : "";
      return `<li class="sched-hist-row">
        <div class="sched-hist-row-top">
          <strong class="sched-hist-title"><code>${escapeHtml(jobLabel)}</code></strong>
          <span class="${statusClass}">${escapeHtml(status)}</span>
        </div>
        <p class="sched-hist-meta muted">${escapeHtml(t("schedulesChat.ranAt", { when }))}</p>
        ${delivery}${err}
      </li>`;
    })
    .join("");
  return `<div class="schedules-histories">
    <p class="muted schedules-histories-lede">${escapeHtml(t("schedulesChat.historiesHint"))}</p>
    <section class="sched-hist-section">
      <h4 class="job-history-heading">${escapeHtml(t("jobs.historyNotSet"))}</h4>
      <ul class="sched-hist-list">${dismissedRows || `<li class="sched-hist-empty muted">${escapeHtml(t("jobs.noDismissed"))}</li>`}</ul>
    </section>
    <section class="sched-hist-section">
      <h4 class="job-history-heading">${escapeHtml(t("jobs.historyRuns"))}</h4>
      <ul class="sched-hist-list">${receiptRows || `<li class="sched-hist-empty muted">${escapeHtml(t("jobs.noReceipts"))}</li>`}</ul>
    </section>
  </div>`;
}


/**
 * Place each pending approval / choice after the last bubble of its turn (V-UX-7 / V-UX-14).
 * Unmatched cards append at the end of the thread.
 * @param {Array<{ role: string, text: string, turnId?: string }>} log
 * @param {unknown[]} pendingApprovals
 * @param {unknown[]} [pendingChoices]
 */
function mergeChatLogWithCards(log, pendingApprovals, pendingChoices) {
  const approvals = Array.isArray(pendingApprovals) ? pendingApprovals : [];
  const choices = Array.isArray(pendingChoices) ? pendingChoices : [];
  if (approvals.length === 0 && choices.length === 0) {
    return log.map((m) => ({ kind: "msg", m }));
  }
  /** @type {Map<string, number>} */
  const lastIdxByTurn = new Map();
  log.forEach((m, i) => {
    if (m.turnId) lastIdxByTurn.set(String(m.turnId), i);
  });
  /** @type {Map<number, Array<{ kind: string, a?: any, c?: any }>>} */
  const insertAfter = new Map();
  const usedA = new Set();
  const usedC = new Set();
  for (const a of approvals) {
    const tid = a && typeof a === "object" && "turnId" in a ? String(a.turnId || "") : "";
    if (tid && lastIdxByTurn.has(tid)) {
      const idx = lastIdxByTurn.get(tid);
      if (idx === undefined) continue;
      if (!insertAfter.has(idx)) insertAfter.set(idx, []);
      insertAfter.get(idx).push({ kind: "approval", a });
      if (a && typeof a === "object" && "id" in a) usedA.add(String(a.id));
    }
  }
  for (const c of choices) {
    const tid = c && typeof c === "object" && "turnId" in c ? String(c.turnId || "") : "";
    if (tid && lastIdxByTurn.has(tid)) {
      const idx = lastIdxByTurn.get(tid);
      if (idx === undefined) continue;
      if (!insertAfter.has(idx)) insertAfter.set(idx, []);
      insertAfter.get(idx).push({ kind: "choice", c });
      if (c && typeof c === "object" && "id" in c) usedC.add(String(c.id));
    }
  }
  /** @type {Array<{ kind: string, m?: any, a?: any, c?: any }>} */
  const out = [];
  log.forEach((m, i) => {
    out.push({ kind: "msg", m });
    for (const row of insertAfter.get(i) || []) out.push(row);
  });
  for (const a of approvals) {
    const id = a && typeof a === "object" && "id" in a ? String(a.id) : "";
    if (id && usedA.has(id)) continue;
    out.push({ kind: "approval", a });
  }
  for (const c of choices) {
    const id = c && typeof c === "object" && "id" in c ? String(c.id) : "";
    if (id && usedC.has(id)) continue;
    out.push({ kind: "choice", c });
  }
  return out;
}

/** @deprecated use mergeChatLogWithCards */
function mergeChatLogWithApprovals(log, pending) {
  return mergeChatLogWithCards(log, pending, []);
}

function chatThreadHtml(log, pending, emptyKey) {
  const merged = mergeChatLogWithCards(log, pending, chatPendingChoices);
  const parts = [];
  for (const row of merged) {
    if (row.kind === "approval") parts.push(approvalCardHtml(row.a));
    else if (row.kind === "choice") {
      const html = choiceCardHtml(row.c);
      if (html) parts.push(html);
    } else {
      const html = chatBubbleHtml(row.m);
      if (html) parts.push(html);
    }
  }
  const sched = scheduleCardHtml(chatPendingSchedule);
  if (sched) parts.push(sched);
  if (parts.length === 0) {
    return `<div class="chat-empty">${escapeHtml(t(emptyKey || "chat.empty"))}</div>`;
  }
  return parts.join("");
}

function bindApprovalActions(root, rows, onDone) {
  root.querySelectorAll(".chat-approval [data-act], .card [data-act]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const card = btn.closest("[data-id]");
      const approval = rows.find((r) => r.id === card?.dataset.id);
      if (!approval) return;
      btn.disabled = true;
      const ans = await rpc("home.answerApproval", {
        id: approval.id,
        decision: btn.dataset.act === "allow" ? "allow" : "deny",
        argsDigest: approval.argsDigest,
        scope: "once",
      });
      if (ans.error) {
        showToast(errMsg(ans) || t("approvals.answerFailed"), "err");
        btn.disabled = false;
        return;
      }
      showToast(
        btn.dataset.act === "allow" ? t("approvals.allowedToast") : t("approvals.deniedToast"),
        "ok",
      );
      await onDone();
    });
  });
}

/** @type {WebSocket | null} */
let sock = null;
let rpcSeq = 1;
/** @type {Map<number, { resolve: (v: unknown) => void, reject: (e: Error) => void }>} */
const pending = new Map();
/** @type {unknown[]} */
const liveEvents = [];
/** @type {Array<{ role: string, text: string, media?: Array<{ kind: string, uri: string, fileName?: string }> }>} */
const chatLog = [];
let chatSessionId = "";
/**
 * Optional title chosen at New chat — applied on first `openSession`, then cleared.
 * Empty / unset → daemon auto-titles from the first user message.
 */
let pendingNewChatTitle = "";
/** When true, the Chats rail shows archived sessions instead of active ones. */
let chatSessionsShowArchived = false;
/** @type {Array<{ role: string, text: string, media?: Array<{ kind: string, uri: string, fileName?: string }> }>} */
const homeChatLog = [];
let homeChatSessionId = "";
/** @type {Array<{ role: string, text: string, media?: Array<{ kind: string, uri: string, fileName?: string }> }>} */
const schedulesChatLog = [];
let schedulesChatSessionId = "";
/** Session ids with an in-flight turn — block empty/delete/archive/remove/switch. */
/** @type {Set<string>} */
const chatTurnsInFlight = new Set();
/** Cancelled/superseded turn ids — ignore late delta/finished. */
const chatStaleTurnIds = new Set();
/** sessionId → turnId we currently expect (follow-up send / finish races). */
const chatExpectedTurnBySession = new Map();
/** @type {Map<string, { turnId: string, workflowSavedId?: string }>} */
const chatLastFinishedTurnBySession = new Map();
/** Bumped on optimistic send so in-flight hydrates cannot wipe newer bubbles. */
let chatTranscriptEpoch = 0;
/**
 * Last model route for the open chat (home:route-decided + predicted seed).
 * @type {{ accountId: string, sessionId?: string, providerId: string, reason?: string, label?: string, model?: string, predicted?: boolean } | null}
 */
let chatRouteChip = null;
/** @type {Map<string, { id: string, label?: string, model?: string, placement?: string, healthy?: boolean, enabled?: boolean }>} */
let chatProviderMetaCache = new Map();
/** Last Strata status patch from WS (merge download.phase/source across ticks). */
let lastStrataStatusPatch = null;
function markChatTurnStale(turnId) {
  if (!turnId) return;
  chatStaleTurnIds.add(turnId);
  while (chatStaleTurnIds.size > 32) {
    const first = chatStaleTurnIds.values().next().value;
    chatStaleTurnIds.delete(first);
  }
}
/**
 * Pending local files for the next send (Chat / Home chat).
 * @type {Array<{ id: string, file: File, name: string, mimeType: string, size: number }>}
 */
let chatPendingFiles = [];
/** @type {Array<{ id: string, file: File, name: string, mimeType: string, size: number }>} */
let homeChatPendingFiles = [];
/** @type {Array<{ id: string, file: File, name: string, mimeType: string, size: number }>} */
let schedulesChatPendingFiles = [];
/**
 * Chat right-side document pane (Markdown / text beside the thread).
 * @type {{ accountId: string, path: string } | null}
 */
let chatDocPane = null;
/** Home Assistant ready for Home chat nav (V-UX-8). */
let haHomeChatReady = false;
let activeView = "chat";

const CHAT_ATTACH_MAX_FILES = 8;
const CHAT_ATTACH_MAX_BYTES = 8 * 1024 * 1024;
/** §9.5g.3 / P2-J — align daemon BROWSER_FORM_FILE_EXT_ALLOW. */
const BROWSER_FORM_FILE_EXT_ALLOW = new Set([
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".txt",
  ".csv",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
]);

const BROWSER_FORM_FILE_EXT_MIME = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/** @param {string} fileName */
function mimeFromBrowserFormFileName(fileName) {
  const lower = String(fileName || "").toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot < 0) return "";
  return BROWSER_FORM_FILE_EXT_MIME[lower.slice(dot)] || "";
}

/**
 * Align daemon matchesBrowserFormFileAccept.
 * @param {string} fileName
 * @param {string} [accept]
 * @param {string} [mimeHint]
 */
function matchesBrowserFormFileAccept(fileName, accept, mimeHint) {
  const raw = String(accept || "").trim();
  if (!raw) return true;
  const lowerName = String(fileName || "").toLowerCase();
  const dot = lowerName.lastIndexOf(".");
  const ext = dot >= 0 ? lowerName.slice(dot) : "";
  const mime = String(mimeHint || mimeFromBrowserFormFileName(fileName) || "")
    .toLowerCase()
    .split(";")[0]
    .trim();
  const tokens = raw
    .split(",")
    .map((tok) => tok.trim().toLowerCase())
    .filter(Boolean);
  if (!tokens.length) return true;
  for (const tok of tokens) {
    if (tok.startsWith(".")) {
      if (ext === tok) return true;
      continue;
    }
    if (tok.endsWith("/*")) {
      if (mime.startsWith(tok.slice(0, -1))) return true;
      continue;
    }
    if (tok.includes("/")) {
      if (mime === tok) return true;
      continue;
    }
    if (ext === `.${tok}`) return true;
  }
  return false;
}

/**
 * §9.5i — parity with daemon assertHandoffOpenUrl / isBlockedHostname.
 * @param {string} raw
 */
function isSafeHandoffOpenUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || "").trim());
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  const h = String(url.hostname || "")
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (
    !h ||
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h === "0.0.0.0" ||
    h === "::1" ||
    h === "metadata.google.internal"
  ) {
    return false;
  }
  if (h.includes(":")) {
    if (h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80")) {
      return false;
    }
  }
  const dotted = h.split(".");
  if (dotted.length === 4 && dotted.every((p) => /^\d+$/.test(p))) {
    const a = Number(dotted[0]);
    const b = Number(dotted[1]);
    if (a === 10 || a === 127 || a === 0) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
  }
  return true;
}

/** @param {File} file */
function browserFormFilePreflight(file) {
  if (!file || !(file.size > 0)) {
    return { ok: false, message: t("choiceCard.fileEmpty") };
  }
  if (file.size > CHAT_ATTACH_MAX_BYTES) {
    return {
      ok: false,
      message: t("chat.attachTooLarge", {
        name: file.name,
        max: formatAttachSize(CHAT_ATTACH_MAX_BYTES),
      }),
    };
  }
  const lower = String(file.name || "").toLowerCase();
  const dot = lower.lastIndexOf(".");
  const ext = dot >= 0 ? lower.slice(dot) : "";
  if (!BROWSER_FORM_FILE_EXT_ALLOW.has(ext)) {
    return { ok: false, message: t("choiceCard.fileTypeRefused", { name: file.name }) };
  }
  const mime = String(file.type || "").toLowerCase().split(";")[0].trim();
  if (
    mime &&
    /^(application\/x-msdownload|application\/x-executable|application\/x-dosexec|application\/javascript|text\/html|application\/x-sh)/i.test(
      mime,
    )
  ) {
    return { ok: false, message: t("choiceCard.fileTypeRefused", { name: file.name }) };
  }
  return { ok: true };
}

/**
 * §9.5g.3 — pick an existing jail/workspace file via home.listSandboxEntries.
 * @param {{ multiple?: boolean, accept?: string }} opts
 * @returns {Promise<string[]>}
 */
function browseJailFilesForForm(opts = {}) {
  const multiple = opts.multiple === true;
  const accept = String(opts.accept || "");
  const aid = accountId();
  if (!aid) return Promise.resolve([]);
  return new Promise((resolve) => {
    /** @type {string[]} */
    const picked = [];
    let path = "";
    const overlay = document.createElement("div");
    overlay.className = "chat-choice-jail-overlay";
    overlay.innerHTML = `<div class="chat-choice-jail-modal" role="dialog" aria-modal="true">
      <div class="chat-choice-jail-head">
        <strong>${escapeHtml(t("choiceCard.browseJail"))}</strong>
        <button type="button" class="secondary" data-jail-act="close">${escapeHtml(t("choiceCard.cancel"))}</button>
      </div>
      <p class="muted chat-choice-jail-path" data-jail-path></p>
      <ul class="chat-choice-jail-list" data-jail-list></ul>
      <div class="row chat-choice-jail-foot">
        <button type="button" class="secondary" data-jail-act="up">${escapeHtml(t("choiceCard.browseUp"))}</button>
        <button type="button" data-jail-act="done" ${multiple ? "" : "hidden"}>${escapeHtml(t("choiceCard.confirm"))}</button>
      </div>
    </div>`;
    document.body.appendChild(overlay);
    const listEl = /** @type {HTMLElement} */ (overlay.querySelector("[data-jail-list]"));
    const pathEl = /** @type {HTMLElement} */ (overlay.querySelector("[data-jail-path]"));
    let parentPath = "";
    const finish = (paths) => {
      overlay.remove();
      resolve(paths);
    };
    const render = async () => {
      const body = await rpc("home.listSandboxEntries", { accountId: aid, path });
      if (body.error) {
        showToast(errMsg(body) || t("choiceCard.failed"), "err");
        finish([]);
        return;
      }
      const res = body.result || {};
      path = String(res.path || "");
      parentPath = res.parent != null ? String(res.parent) : "";
      pathEl.textContent = path || "/";
      const entries = Array.isArray(res.entries) ? res.entries : [];
      listEl.innerHTML = entries
        .map((e) => {
          const kind = e.kind === "dir" ? "dir" : "file";
          const name = escapeHtml(e.name || "");
          const ep = escapeHtml(e.path || "");
          return `<li><button type="button" data-jail-kind="${kind}" data-jail-path="${ep}">${kind === "dir" ? "[dir] " : ""}${name}</button></li>`;
        })
        .join("");
    };
    overlay.addEventListener("click", async (ev) => {
      const tEl = /** @type {HTMLElement} */ (ev.target);
      const act = tEl.getAttribute?.("data-jail-act");
      if (act === "close") {
        finish([]);
        return;
      }
      if (act === "up") {
        path = parentPath || "";
        await render();
        return;
      }
      if (act === "done") {
        if (picked.length > CHAT_ATTACH_MAX_FILES) {
          showToast(
            t("chat.attachTooMany", { n: String(CHAT_ATTACH_MAX_FILES) }),
            "err",
          );
          return;
        }
        finish(picked.slice());
        return;
      }
      const btn = tEl.closest?.("[data-jail-kind]");
      if (!btn) return;
      const kind = btn.getAttribute("data-jail-kind");
      const ep = btn.getAttribute("data-jail-path") || "";
      if (kind === "dir") {
        path = ep;
        await render();
        return;
      }
      if (!ep) return;
      const base = ep.split("/").pop() || ep;
      const lower = base.toLowerCase();
      const dot = lower.lastIndexOf(".");
      const ext = dot >= 0 ? lower.slice(dot) : "";
      if (!BROWSER_FORM_FILE_EXT_ALLOW.has(ext)) {
        showToast(t("choiceCard.fileTypeRefused", { name: base }), "err");
        return;
      }
      if (!matchesBrowserFormFileAccept(base, accept)) {
        showToast(t("choiceCard.fileTypeRefused", { name: base }), "err");
        return;
      }
      if (!multiple) {
        finish([ep]);
        return;
      }
      if (picked.length >= CHAT_ATTACH_MAX_FILES) {
        showToast(
          t("chat.attachTooMany", { n: String(CHAT_ATTACH_MAX_FILES) }),
          "err",
        );
        return;
      }
      if (!picked.includes(ep)) picked.push(ep);
      showToast(`${picked.length}: ${base}`, "ok");
    });
    void render();
  });
}

function isChatSurface(view) {
  return view === "chat" || view === "homeChat" || view === "schedulesChat";
}

function purposeForView(view) {
  if (view === "homeChat") return "home";
  if (view === "schedulesChat") return "schedules";
  return "general";
}

function dedicatedChat(purpose) {
  return purpose === "home" || purpose === "schedules";
}

function chatLogForPurpose(purpose) {
  if (purpose === "home") return homeChatLog;
  if (purpose === "schedules") return schedulesChatLog;
  return chatLog;
}

function readChatSessionId(purpose) {
  if (purpose === "home") return homeChatSessionId;
  if (purpose === "schedules") return schedulesChatSessionId;
  return chatSessionId;
}

function writeChatSessionId(purpose, sid) {
  if (purpose === "home") homeChatSessionId = sid;
  else if (purpose === "schedules") schedulesChatSessionId = sid;
  else chatSessionId = sid;
}

function emptyKeyForPurpose(purpose) {
  if (purpose === "home") return "homeChat.empty";
  if (purpose === "schedules") return "schedulesChat.empty";
  return "chat.empty";
}

/** @param {boolean | string} which home boolean or purpose */
function pendingFilesForView(which) {
  if (which === "home" || which === true) return homeChatPendingFiles;
  if (which === "schedules") return schedulesChatPendingFiles;
  return chatPendingFiles;
}

/** @param {boolean | string} which */
function setPendingFilesForView(which, next) {
  if (which === "home" || which === true) homeChatPendingFiles = next;
  else if (which === "schedules") schedulesChatPendingFiles = next;
  else chatPendingFiles = next;
}

/**
 * Editable cron field + Owner-facing help (only render when the user can change it).
 * @param {{ inputId?: string, name?: string, value?: string }} [opts]
 */
function cronScheduleFieldHtml(opts = {}) {
  const inputId = opts.inputId || "cron-expr";
  const name = opts.name || "cron";
  const value = opts.value != null ? String(opts.value) : "";
  const examples = [
    ["standing.cronExDaily", "standing.cronExDailyVal"],
    ["standing.cronExWeekdays", "standing.cronExWeekdaysVal"],
    ["standing.cronExMonday", "standing.cronExMondayVal"],
    ["standing.cronExHourly", "standing.cronExHourlyVal"],
  ];
  const chips = examples
    .map(([labelKey, valKey]) => {
      const expr = t(valKey);
      return `<button type="button" class="ghost cron-ex-chip" data-cron-fill="${escapeHtml(expr)}" data-cron-target="${escapeHtml(inputId)}" title="${escapeHtml(expr)}">${escapeHtml(t(labelKey))}</button>`;
    })
    .join("");
  return `<label class="cron-schedule-field" for="${escapeHtml(inputId)}">${escapeHtml(t("standing.cron"))}
              <input type="text" name="${escapeHtml(name)}" id="${escapeHtml(inputId)}" value="${escapeHtml(value)}" placeholder="${escapeHtml(t("standing.cronPlaceholder"))}" autocomplete="off" spellcheck="false" />
            </label>
            <div class="cron-schedule-help muted">
              <p>${escapeHtml(t("standing.cronExplain"))}</p>
              <p>${escapeHtml(t("standing.cronFields"))}</p>
              <p>${escapeHtml(t("standing.cronStar"))}</p>
              <p class="cron-ex-title"><strong>${escapeHtml(t("standing.cronExamplesTitle"))}</strong></p>
              <div class="cron-ex-row">${chips}</div>
              <p class="cron-tip">${escapeHtml(t("standing.cronTip"))}</p>
            </div>`;
}

/** Wire example chips from {@link cronScheduleFieldHtml}. */
function wireCronScheduleExamples(root = document) {
  root.querySelectorAll("[data-cron-fill]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const expr = btn.getAttribute("data-cron-fill") || "";
      const targetId = btn.getAttribute("data-cron-target") || "";
      const input = /** @type {HTMLInputElement | null} */ (
        targetId ? document.getElementById(targetId) : null
      );
      if (!input || !expr) return;
      input.value = expr;
      input.focus();
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  });
}

/**
 * Human WHEN for a 5-field cron (list rows — never show raw "cron" alone).
 * @param {string} expr
 */
function humanCronExprLabel(expr) {
  const parts = String(expr || "").trim().split(/\s+/);
  if (parts.length < 5) return expr || "";
  const [minute, hour, dom, month, dow] = parts;
  const clock =
    hour !== "*" && minute !== "*"
      ? `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
      : "";
  if (dom === "*" && month === "*" && dow === "*" && clock) {
    return `${t("jobs.kindDaily")} ${clock}`;
  }
  if (dom === "*" && month === "*" && dow === "1-5" && clock) {
    return `${t("jobs.kindWeekdays")} ${clock}`;
  }
  if (dom === "*" && month === "*" && /^\d$/.test(dow || "") && clock) {
    const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const name = names[Number(dow)] || dow;
    return `${t("jobs.kindWeekly")} ${name} ${clock}`;
  }
  return expr;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

function formatAttachSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function chatAttachChipsHtml(files) {
  if (!files.length) return "";
  return `<ul class="chat-attach-list" id="chat-attach-list">${files
    .map(
      (f) => `<li class="chat-attach-chip" data-attach-id="${escapeHtml(f.id)}">
        <span class="chat-attach-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>
        <span class="chat-attach-size muted">${escapeHtml(formatAttachSize(f.size))}</span>
        <button type="button" class="chat-attach-remove" data-attach-remove="${escapeHtml(f.id)}" aria-label="${escapeHtml(t("chat.attachRemove"))}">×</button>
      </li>`,
    )
    .join("")}</ul>`;
}

function chatRouteProviderLabel(providerId, meta) {
  if (meta?.label) return String(meta.label);
  if (providerId === "envoyhome-local") return "llama.cpp";
  if (providerId === "envoyhome-strata") return "Strata";
  if (providerId === "ollama") return "Ollama";
  return providerId;
}

function chatRouteChipText() {
  if (!chatRouteChip?.providerId) return "";
  const name = chatRouteChip.label || chatRouteProviderLabel(chatRouteChip.providerId, null);
  const model = chatRouteChip.model ? ` · ${chatRouteChip.model}` : "";
  const detail = `${name}${model}`;
  if (chatRouteChip.reason === "local_fallback") {
    return t("chat.usingFallback", { name: detail });
  }
  return t("chat.usingModel", { name: detail });
}

function chatRouteChipHtml() {
  const text = chatRouteChipText();
  if (!text) return "";
  const fb = chatRouteChip?.reason === "local_fallback" ? " is-fallback" : "";
  return `<p class="muted chat-using-chip${fb}" id="chat-using-chip" data-provider="${escapeHtml(chatRouteChip.providerId)}"${chatRouteChip.predicted ? ' data-predicted="1"' : ""}>${escapeHtml(text)}</p>`;
}

/** @param {unknown} g home:turn-finished.webGrounding */
function chatWebGroundingMetaSuffix(g) {
  if (!g || typeof g !== "object") return "";
  const engine =
    typeof /** @type {{ engine?: string }} */ (g).engine === "string"
      ? /** @type {{ engine?: string }} */ (g).engine.trim()
      : "";
  const provider =
    typeof /** @type {{ provider?: string }} */ (g).provider === "string"
      ? /** @type {{ provider?: string }} */ (g).provider.trim()
      : "";
  const meta = engine || provider;
  return meta ? ` · ${meta}` : "";
}

/** @param {unknown} g */
function chatWebGroundingLabel(g) {
  if (!g || typeof g !== "object") return "";
  const src = /** @type {{ source?: string }} */ (g).source;
  if (src === "none" || !src) return "";
  const meta = chatWebGroundingMetaSuffix(g);
  const hitCount =
    typeof /** @type {{ hitCount?: number }} */ (g).hitCount === "number"
      ? /** @type {{ hitCount?: number }} */ (g).hitCount
      : 0;
  const ok = /** @type {{ ok?: boolean }} */ (g).ok;
  if (src === "web_extract") {
    return ok !== false && hitCount > 0
      ? t("chat.groundingExtractOk")
      : t("chat.groundingExtractEmpty");
  }
  if (src === "web_research") {
    return ok !== false && hitCount > 0
      ? t("chat.groundingResearchHits", { meta, count: hitCount })
      : t("chat.groundingResearchEmpty", { meta });
  }
  if (src === "web_search") {
    if (ok !== false && hitCount > 0) {
      return t("chat.groundingSearchHits", { meta, count: hitCount });
    }
    const code =
      typeof /** @type {{ code?: string }} */ (g).code === "string"
        ? /** @type {{ code?: string }} */ (g).code.trim()
        : "";
    const failureKind =
      typeof /** @type {{ failureKind?: string }} */ (g).failureKind === "string"
        ? /** @type {{ failureKind?: string }} */ (g).failureKind.trim()
        : "";
    const elapsedMs =
      typeof /** @type {{ elapsedMs?: number }} */ (g).elapsedMs === "number"
        ? /** @type {{ elapsedMs?: number }} */ (g).elapsedMs
        : undefined;
    const budgetMs =
      typeof /** @type {{ budgetMs?: number }} */ (g).budgetMs === "number"
        ? /** @type {{ budgetMs?: number }} */ (g).budgetMs
        : undefined;
    const wall =
      elapsedMs !== undefined && Number.isFinite(elapsedMs)
        ? `${(elapsedMs / 1000).toFixed(1)}s`
        : "";
    const cap =
      failureKind === "harness_tool_timeout" &&
      budgetMs !== undefined &&
      Number.isFinite(budgetMs)
        ? `cap ${(budgetMs / 1000).toFixed(0)}s`
        : "";
    const timing =
      wall || cap
        ? ` · ${[wall && `wall ${wall}`, cap].filter(Boolean).join(" · ")}`
        : "";
    const kindSuffix = failureKind ? ` · ${failureKind}` : "";
    return t("chat.groundingSearchEmpty", {
      meta,
      code: code || failureKind ? ` (${code || "fail"}${kindSuffix}${timing})` : timing ? ` (${timing.trim()})` : "",
    });
  }
  return "";
}

/** @param {unknown} g */
function chatWebGroundingHtml(g) {
  const label = chatWebGroundingLabel(g);
  if (!label) return "";
  const src =
    g && typeof g === "object" && typeof /** @type {{ source?: string }} */ (g).source === "string"
      ? /** @type {{ source?: string }} */ (g).source
      : "none";
  const urls = Array.isArray(/** @type {{ urls?: unknown[] }} */ (g).urls)
    ? /** @type {{ urls?: unknown[] }} */ (g).urls.filter((u) => typeof u === "string" && u)
    : [];
  const links =
    urls.length > 0
      ? `<ul class="chat-web-grounding-links">${urls
          .slice(0, 6)
          .map(
            (u) =>
              `<li><a href="${escapeHtml(u)}" target="_blank" rel="noopener noreferrer">${escapeHtml(u)}</a></li>`,
          )
          .join("")}</ul>`
      : "";
  const hitCount =
    typeof /** @type {{ hitCount?: number }} */ (g).hitCount === "number"
      ? /** @type {{ hitCount?: number }} */ (g).hitCount
      : 0;
  const ok = /** @type {{ ok?: boolean }} */ (g).ok;
  let warn = "";
  if (src === "none") warn = " is-muted";
  else if (ok === false || hitCount === 0) warn = " is-warn";
  return `<div class="chat-web-grounding${warn}" data-grounding="${escapeHtml(src)}"><span class="chat-web-grounding-label">${escapeHtml(label)}</span>${links}</div>`;
}

/** @param {Array<Record<string, unknown>>} log */
function attachWebGroundingToLog(log, turnId, grounding) {
  if (!turnId || !grounding) return;
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i].role === "assistant" && log[i].turnId === turnId) {
      log[i].webGrounding = grounding;
      return;
    }
  }
  const last = log[log.length - 1];
  if (last?.role === "assistant") last.webGrounding = grounding;
}

function patchChatUsingChip() {
  const form = document.getElementById("chat-form");
  if (!form) return;
  let el = document.getElementById("chat-using-chip");
  const text = chatRouteChipText();
  if (!text) {
    el?.remove();
    return;
  }
  if (!el) {
    const main = form.querySelector(".chat-composer-main");
    if (!main) return;
    main.insertAdjacentHTML("afterbegin", chatRouteChipHtml());
    return;
  }
  el.textContent = text;
  el.dataset.provider = chatRouteChip.providerId;
  el.classList.toggle("is-fallback", chatRouteChip.reason === "local_fallback");
  if (chatRouteChip.predicted) el.dataset.predicted = "1";
  else delete el.dataset.predicted;
}

function rememberProvidersMeta(providers) {
  chatProviderMetaCache = new Map();
  for (const p of providers || []) {
    if (!p?.id) continue;
    chatProviderMetaCache.set(String(p.id), p);
  }
}

function enrichChatRouteFromCache() {
  if (!chatRouteChip?.providerId) return;
  const meta = chatProviderMetaCache.get(chatRouteChip.providerId);
  if (!meta) return;
  chatRouteChip = {
    ...chatRouteChip,
    label: chatRouteProviderLabel(chatRouteChip.providerId, meta),
    ...(meta.model ? { model: String(meta.model) } : {}),
  };
}

/**
 * Cloud only: one confirm before enable/start. Cancel aborts — local is not started.
 * @param {string} engineLabel
 * @returns {Promise<boolean>} false when the user cancels or filter switch fails
 */
async function confirmLocalEngineBeforeStart(engineLabel) {
  const aid = accountId();
  const label = String(engineLabel || "").trim() || "local";
  if (!aid) return true;
  try {
    const body = await listProvidersRpc(aid);
    if (body.error) return true;
    const result = body.result || {};
    if (result.localOnly === true || result.placementFilter === "local") {
      return true;
    }
    if (result.placementFilter !== "cloud") {
      return true;
    }
    const ok = await confirmDialog({
      title: t("models.cloudOnlyStartTitle"),
      body: t("models.cloudOnlyStartBody", { engine: label }),
      okLabel: t("models.cloudOnlyStartYes"),
      cancelLabel: t("models.cloudOnlyStartNo"),
    });
    if (!ok) return false;
    const ans = await rpc("home.setPlacementFilter", {
      accountId: aid,
      filter: "local",
      shared: true,
    });
    if (ans.error) {
      showToast(errMsg(ans) || t("models.offerLocalOnlyFailed"), "err");
      return false;
    }
    return true;
  } catch (e) {
    showToast(e instanceof Error ? e.message : String(e), "err");
    return false;
  }
}

/** @param {string} engineLabel */
async function notifyLocalEngineReady(engineLabel) {
  const label = String(engineLabel || "").trim() || "local";
  const aid = accountId();
  let routing = t("models.poolAny");
  if (aid) {
    try {
      const body = await listProvidersRpc(aid);
      const pf = body.result?.placementFilter || "any";
      if (body.result?.localOnly === true || pf === "local") {
        routing = t("models.poolLocal");
      } else if (pf === "cloud") {
        routing = t("models.poolCloud");
      }
    } catch {
      /* toast still useful */
    }
  }
  showToast(t("models.localEngineReady", { engine: label, routing }), "ok");
  if (!aid) return;
  await seedChatRouteChip(aid, { force: true });
  patchChatUsingChip();
}

/**
 * Seed “using …” from listProviders before the first turn (predicted).
 * Prefer healthy local under Local only; else default; soft-fallback → cloud note.
 * @param {string} aid
 * @param {{ force?: boolean }} [opts]
 */
async function seedChatRouteChip(aid, opts = {}) {
  if (!aid) return;
  try {
    const body = await listProvidersRpc(aid);
    if (body.error) return;
    const result = body.result || {};
    rememberProvidersMeta(result.providers || []);
    const openSid = isChatSurface(activeView)
      ? readChatSessionId(purposeForView(activeView))
      : "";
    const sessionMismatch =
      Boolean(chatRouteChip?.sessionId) &&
      Boolean(openSid) &&
      chatRouteChip.sessionId !== openSid;
    // Keep a live route only when still accurate: same account/session, not
    // cloud-fallback (local may have recovered), and not force-refresh.
    const keepLive =
      !opts.force &&
      !sessionMismatch &&
      chatRouteChip?.accountId === aid &&
      chatRouteChip.providerId &&
      !chatRouteChip.predicted &&
      chatRouteChip.reason !== "local_fallback";
    if (keepLive) {
      enrichChatRouteFromCache();
      return;
    }
    const providers = result.providers || [];
    const filter = result.placementFilter || "any";
    const softFb = result.localCloudFallback !== false;
    const defId = typeof result.defaultProviderId === "string" ? result.defaultProviderId : "";
    /** @type {{ id: string, label?: string, model?: string, placement?: string, healthy?: boolean, enabled?: boolean } | undefined} */
    let pick;
    let reason = "default";
    if (filter === "local") {
      pick = providers.find(
        (p) => p.placement === "local" && p.enabled === true && p.healthy === true,
      );
      if (!pick && softFb) {
        // Soft-fallback prediction is cloud-only — never label a local as local_fallback.
        pick =
          (defId &&
            providers.find(
              (p) =>
                p.id === defId &&
                p.placement !== "local" &&
                p.enabled === true,
            )) ||
          providers.find((p) => p.placement === "cloud" && p.enabled === true);
        if (pick) reason = "local_fallback";
      }
      if (!pick) {
        pick =
          providers.find((p) => p.placement === "local" && p.enabled === true) ||
          (defId
            ? providers.find((p) => p.id === defId && p.enabled === true)
            : undefined);
      }
    } else {
      pick = defId
        ? providers.find((p) => p.id === defId && p.enabled === true)
        : undefined;
      if (!pick) pick = providers.find((p) => p.enabled === true);
    }
    if (!pick?.id) return;
    chatRouteChip = {
      accountId: aid,
      ...(openSid ? { sessionId: openSid } : {}),
      providerId: String(pick.id),
      reason,
      label: chatRouteProviderLabel(String(pick.id), pick),
      ...(pick.model ? { model: String(pick.model) } : {}),
      predicted: true,
    };
  } catch {
    /* best-effort chip */
  }
}

async function applyChatRouteDecided(data) {
  const providerId = typeof data?.providerId === "string" ? data.providerId : "";
  const aid = typeof data?.accountId === "string" ? data.accountId : "";
  if (!providerId || !aid) return;
  if (aid !== accountId()) return;
  const sessionId = typeof data?.sessionId === "string" ? data.sessionId : undefined;
  const openSid =
    isChatSurface(activeView) ? readChatSessionId(purposeForView(activeView)) : "";
  // Only the open chat thread owns the chip — ignore other sessions/Home turns.
  if (sessionId && openSid && sessionId !== openSid) return;
  if (!chatProviderMetaCache.has(providerId)) {
    try {
      const body = await listProvidersRpc(aid);
      if (!body.error) rememberProvidersMeta(body.result?.providers || []);
    } catch {
      /* ignore */
    }
  }
  const meta = chatProviderMetaCache.get(providerId);
  chatRouteChip = {
    accountId: aid,
    ...(sessionId || openSid ? { sessionId: sessionId || openSid } : {}),
    providerId,
    reason: typeof data?.reason === "string" ? data.reason : undefined,
    label: chatRouteProviderLabel(providerId, meta),
    ...(meta?.model ? { model: String(meta.model) } : {}),
    predicted: false,
  };
  patchChatUsingChip();
}

/** @param {string} name */
function isChatDataSpreadsheetName(name) {
  return /\.(csv|xlsx)$/i.test(String(name || ""));
}

/**
 * Compact CSV/XLSX assist strip — seeds composer only (no approval bypass).
 * @param {Array<{ name?: string }>} files
 * @param {boolean} sqlReady
 */
function chatDataAssistHtml(files, sqlReady) {
  if (!files.some((f) => isChatDataSpreadsheetName(f.name || ""))) return "";
  const joinLabel = sqlReady
    ? t("chat.dataAssistJoin")
    : t("chat.dataAssistInstallDuckdb");
  return `<div class="chat-data-assist" id="chat-data-assist">
    <p class="muted chat-data-assist-hint">${escapeHtml(t("chat.dataAssistHint"))}</p>
    <div class="chat-data-assist-actions">
      <button type="button" class="secondary" data-data-assist="clean">${escapeHtml(t("chat.dataAssistClean"))}</button>
      <button type="button" class="secondary" data-data-assist="ask">${escapeHtml(t("chat.dataAssistAsk"))}</button>
      <button type="button" class="secondary" data-data-assist="${sqlReady ? "join" : "install-sql"}">${escapeHtml(joinLabel)}</button>
    </div>
  </div>`;
}

/** Cached DuckDB ready flag for chat assist (refreshed on attach UI). */
let chatLocalSqlReadyCache = false;
let chatLocalSqlReadyFetchedAt = 0;

async function refreshChatLocalSqlReady() {
  const now = Date.now();
  if (now - chatLocalSqlReadyFetchedAt < 15_000) return chatLocalSqlReadyCache;
  chatLocalSqlReadyFetchedAt = now;
  try {
    const body = await rpc("home.getLocalSqlStatus", {});
    chatLocalSqlReadyCache = body?.result?.localSqlRuntime === "ready";
  } catch {
    chatLocalSqlReadyCache = false;
  }
  return chatLocalSqlReadyCache;
}

/** Web Speech API (macOS WKWebView → Apple Speech; WebView2 often cloud). */
function speechRecognitionCtor() {
  const w = typeof window !== "undefined" ? window : undefined;
  if (!w) return null;
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function chatVoiceSupported() {
  return Boolean(speechRecognitionCtor());
}

function chatOsDictationHint() {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  if (/Windows/i.test(ua)) return t("chat.voiceHintWin");
  if (/Mac OS X|Macintosh/i.test(ua)) return t("chat.voiceHintMac");
  return t("chat.voiceHintGeneric");
}

/** Mic icon for the Chat voice control (matches nav stroke icons). */
function chatMicIconSvg() {
  return `<svg class="chat-voice-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v1a7 7 0 0 1-14 0v-1"/><line x1="12" y1="19" x2="12" y2="22"/><line x1="8" y1="22" x2="16" y2="22"/></svg>`;
}

/** Paperclip for Chat attach (same stroke weight as mic). */
function chatAttachIconSvg() {
  return `<svg class="chat-attach-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>`;
}

function chatTrashIconSvg(size = 16) {
  return `<svg class="chat-trash-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`;
}

function chatEmptyIconSvg(size = 16) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M4 6l1-2h14l1 2"/></svg>`;
}

function chatUnarchiveIconSvg(size = 16) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><polyline points="9 13 12 10 15 13"/><line x1="12" y1="10" x2="12" y2="17"/></svg>`;
}

/** Menu row with leading icon (chrome trash + rail ⋯ menus). */
function chatMenuItemHtml({
  actionAttr,
  actionValue,
  label,
  iconHtml,
  danger = false,
  extraAttrs = "",
}) {
  const cls = danger ? "chat-menu-item danger" : "chat-menu-item";
  const extra = extraAttrs ? ` ${extraAttrs}` : "";
  return `<button type="button" class="${cls}" ${actionAttr}="${escapeHtml(actionValue)}"${extra}><span class="chat-menu-item-icon" aria-hidden="true">${iconHtml}</span><span class="chat-menu-item-label">${escapeHtml(label)}</span></button>`;
}

function chatMenuSepHtml() {
  return `<div class="chat-menu-sep" role="separator"></div>`;
}

/** EnvoyMesh Social `CopyIcon` — stroke clipboard glyph. */
function chatCopyIconSvg(size = 14) {
  return `<svg class="chat-copy-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
}

/** Hover/focus actions footer — peer EnvoyMesh Social `message-bubble-actions`. */
function chatBubbleActionsHtml(copyText, messageId) {
  const copy =
    copyText &&
    `<button type="button" class="bubble-action bubble-copy" data-copy-msg title="${escapeHtml(t("chat.copyMessage"))}" aria-label="${escapeHtml(t("chat.copyMessage"))}">${chatCopyIconSvg(14)}</button>`;
  const del =
    messageId &&
    `<button type="button" class="bubble-action bubble-delete" data-del-msg title="${escapeHtml(t("chat.deleteMessage"))}" aria-label="${escapeHtml(t("chat.deleteMessage"))}">${chatTrashIconSvg(14)}</button>`;
  if (!copy && !del) return "";
  return `<div class="bubble-actions">${copy || ""}${del || ""}</div>`;
}

function setChatVoiceBtnState(listening) {
  const btn = document.getElementById("chat-voice");
  if (!btn) return;
  const label = listening ? t("chat.voiceStop") : t("chat.voice");
  btn.classList.toggle("is-listening", Boolean(listening));
  btn.setAttribute("aria-pressed", listening ? "true" : "false");
  btn.setAttribute("aria-label", label);
  // Idle hover: OS-specific dictation tip when Web Speech is missing, else OS STT note.
  btn.title = listening
    ? label
    : chatVoiceSupported()
      ? t("chat.voiceHintOs")
      : chatOsDictationHint();
  btn.innerHTML = chatMicIconSvg();
}

/** @type {InstanceType<NonNullable<ReturnType<typeof speechRecognitionCtor>>> | null} */
let chatSpeechRec = null;
/** Prefix in the input before the current recognition session started. */
let chatSpeechBase = "";

function stopChatSpeech() {
  const rec = chatSpeechRec;
  chatSpeechRec = null;
  chatSpeechBase = "";
  if (rec) {
    try {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      rec.stop();
    } catch {
      /* ignore */
    }
  }
  setChatVoiceBtnState(false);
}

/**
 * Toggle push-to-talk dictation into #chat-input (OS / WebView speech service).
 * @param {HTMLInputElement | null} input
 */
function toggleChatSpeech(input) {
  if (!input) return;
  if (chatSpeechRec) {
    stopChatSpeech();
    return;
  }
  const Ctor = speechRecognitionCtor();
  if (!Ctor) {
    // No Web Speech (common WebView gaps) — point at OS dictation (Win+H / macOS).
    showToast(chatOsDictationHint(), "ok");
    return;
  }
  /** @type {any} */
  const rec = new Ctor();
  rec.continuous = false;
  rec.interimResults = true;
  try {
    const lang =
      (typeof document !== "undefined" && document.documentElement.lang) ||
      (typeof navigator !== "undefined" && navigator.language) ||
      "en-US";
    rec.lang = lang;
  } catch {
    /* ignore */
  }
  chatSpeechBase = String(input.value || "");
  if (chatSpeechBase && !/\s$/.test(chatSpeechBase)) chatSpeechBase += " ";
  chatSpeechRec = rec;
  setChatVoiceBtnState(true);
  rec.onresult = (event) => {
    let interim = "";
    let finalText = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const row = event.results[i];
      const piece = row?.[0]?.transcript || "";
      if (row.isFinal) finalText += piece;
      else interim += piece;
    }
    input.value = chatSpeechBase + finalText + interim;
    if (finalText) chatSpeechBase = chatSpeechBase + finalText;
  };
  rec.onerror = (ev) => {
    const err = ev && typeof ev === "object" && "error" in ev ? String(ev.error) : "";
    stopChatSpeech();
    if (err === "aborted" || err === "no-speech") return;
    if (err === "not-allowed" || err === "service-not-allowed") {
      showToast(t("chat.voiceDenied"), "err");
      return;
    }
    showToast(t("chat.voiceFailed"), "err");
  };
  rec.onend = () => {
    if (chatSpeechRec === rec) stopChatSpeech();
  };
  try {
    rec.start();
  } catch {
    stopChatSpeech();
    showToast(t("chat.voiceFailed"), "err");
  }
}
/** @type {Array<{ accountId: string, displayName?: string, createdAt?: string, timeZone?: string }>} */
let cachedAccounts = [];
/**
 * Last QR mint in this Settings session — reopen Pair devices without stacking
 * another unused code (daemon also prunes unused QR rows).
 * @type {{ uri: string, deviceId?: string, accountId?: string } | null}
 */
let cachedPairingMint = null;
/** Profile the next Mesh invite binds to (Pair devices). */
let inviteAccountId = "";

/**
 * Split assistant text into visible reply vs model `<think>` reasoning.
 * Unclosed think (streaming) is treated as a think segment through end-of-string.
 * @param {string} text
 * @returns {Array<{ kind: "text" | "think", text: string }>}
 */
function splitAssistantSegments(text) {
  const raw = String(text || "");
  if (!raw) return [];
  /** @type {Array<{ kind: "text" | "think", text: string }>} */
  const parts = [];
  const re = /<think\b[^>]*>([\s\S]*?)(?:<\/think>|$)/gi;
  let last = 0;
  let m;
  while ((m = re.exec(raw)) !== null) {
    if (m.index > last) {
      const chunk = raw.slice(last, m.index).replace(/<\/?think\b[^>]*>/gi, "");
      if (chunk) parts.push({ kind: "text", text: chunk });
    }
    parts.push({ kind: "think", text: m[1] ?? "" });
    last = m.index + m[0].length;
  }
  if (last < raw.length) {
    const chunk = raw.slice(last).replace(/<\/?think\b[^>]*>/gi, "");
    if (chunk) parts.push({ kind: "text", text: chunk });
  }
  if (parts.length === 0 && raw.trim()) parts.push({ kind: "text", text: raw });
  return parts;
}

/** Visible reply only (no think bodies) — used when a plain string is needed. */
function displayChatText(text) {
  const visible = splitAssistantSegments(text)
    .filter((p) => p.kind === "text")
    .map((p) => p.text)
    .join("")
    .trim();
  if (visible) return visible;
  if (/<think\b/i.test(String(text || ""))) return t("chat.replyHiddenReasoning");
  return String(text || "").trim();
}

/**
 * HTML for an assistant bubble: think blocks are collapsed `<details>`;
 * visible reply uses Design §9.5 format (plain escape vs markdown).
 * Mesh-first: prefer `artifactPath` (in-app over home.*) over `artifactUrl`.
 * @param {string} text
 * @param {"plain"|"markdown"|"link"|string|undefined} format
 * @param {string|undefined} artifactPath
 * @param {string|undefined} artifactUrl
 */
function formatAssistantHtml(text, format, artifactPath, artifactUrl) {
  const segments = splitAssistantSegments(humanizeScheduleChatText(text));
  const mentioned = extractSandboxFilePaths(text).filter((p) => p !== artifactPath);
  const hasOpen =
    (typeof artifactPath === "string" && artifactPath) ||
    (format === "link" && typeof artifactUrl === "string" && artifactUrl) ||
    mentioned.length > 0;
  if (segments.length === 0 && !hasOpen) return "";
  const label = escapeHtml(t("chat.thought"));
  const resolved =
    format === "plain" || format === "markdown" || format === "link"
      ? format
      : classifyChatFormat(
          segments
            .filter((p) => p.kind === "text")
            .map((p) => p.text)
            .join(""),
        );
  const body = segments
    .map((seg) => {
      if (seg.kind === "think") {
        return `<details class="chat-think"><summary>${label}</summary><div class="chat-think-body">${escapeHtml(seg.text)}</div></details>`;
      }
      if (resolved === "plain") {
        return `<div class="chat-plain">${escapeHtml(seg.text)}</div>`;
      }
      return `<div class="chat-md">${renderChatMarkdown(seg.text)}</div>`;
    })
    .join("");
  /** @type {string[]} */
  const links = [];
  // Prefer mesh path whenever present (even if format drifted to markdown).
  if (typeof artifactPath === "string" && artifactPath) {
    links.push(
      `<button type="button" class="chat-artifact-open" data-artifact-path="${escapeHtml(artifactPath)}">${escapeHtml(t("chat.openArtifact"))}</button>`,
    );
  } else if (resolved === "link" && typeof artifactUrl === "string" && artifactUrl) {
    const href = escapeHtml(artifactUrl);
    links.push(
      `<a href="${href}" target="_blank" rel="noopener noreferrer">${escapeHtml(t("chat.openArtifact"))}</a>`,
    );
  }
  for (const p of mentioned) {
    const name = p.includes("/") ? p.slice(p.lastIndexOf("/") + 1) : p;
    const isExport = /^output\/exports\//i.test(p);
    const isExtract =
      /^output\/extracts\//i.test(p) || /\.extract\.md$/i.test(p);
    const openLabel = isExport
      ? t("chat.openExport", { name })
      : isExtract
        ? t("chat.openExtract", { name })
        : t("chat.openFile", { name });
    links.push(
      `<button type="button" class="chat-artifact-open" data-artifact-path="${escapeHtml(p)}">${escapeHtml(openLabel)}</button>`,
    );
    // Align with Design §9.5j / packages/daemon/src/promote-paths.ts
    if (canPromoteKnowledgePathClient(p)) {
      links.push(
        `<button type="button" class="chat-artifact-promote" data-promote-path="${escapeHtml(p)}">${escapeHtml(t("chat.promoteKnowledge"))}</button>`,
      );
    }
  }
  if (links.length === 0) return body;
  return `${body}<p class="chat-artifact-link">${links.join(" ")}</p>`;
}

/**
 * Resolve the in-memory log for a turn event. Returns null when the event is
 * for a session that is not open — never fall back to the visible thread.
 */
function chatLogForSession(sessionId) {
  if (!sessionId) return null;
  if (homeChatSessionId && sessionId === homeChatSessionId) return homeChatLog;
  if (schedulesChatSessionId && sessionId === schedulesChatSessionId) return schedulesChatLog;
  if (chatSessionId && sessionId === chatSessionId) return chatLog;
  return null;
}

function markChatTurnInFlight(sessionId, on) {
  if (!sessionId) return;
  if (on) chatTurnsInFlight.add(sessionId);
  else chatTurnsInFlight.delete(sessionId);
}

function chatSessionBusy(sessionId) {
  return Boolean(sessionId && chatTurnsInFlight.has(sessionId));
}

function assertChatNotBusy(sessionId) {
  if (chatSessionBusy(sessionId)) {
    throw new Error(t("chat.busyTurn"));
  }
}

function clearThinkingPlaceholders(log) {
  const marker = t("chat.thinking");
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i].role === "system" && log[i].text === marker) log.splice(i, 1);
  }
}

/** Drop the optimistic user bubble when upload/send fails (no turnId yet). */
function removeFailedOptimisticUser(log) {
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i].role === "user" && !log[i].turnId) {
      log.splice(i, 1);
      break;
    }
  }
}

function chatBubbleHtml(m) {
  const role = escapeHtml(m.role);
  const media = Array.isArray(m.media) ? m.media : [];
  const mediaHtml =
    media.length && m.role === "user"
      ? `<ul class="chat-bubble-attach">${media
          .map((a) => {
            const label = a.fileName || a.uri || a.kind || "file";
            return `<li><span class="chat-bubble-attach-kind">${escapeHtml(a.kind || "file")}</span> ${escapeHtml(label)}</li>`;
          })
          .join("")}</ul>`
      : "";
  const messageId =
    typeof m.messageId === "string" && m.messageId ? m.messageId : "";
  const mid = messageId ? ` data-message-id="${escapeHtml(messageId)}"` : "";
  if (m.role === "system") {
    const text = String(m.text || "");
    if (!text) return "";
    return `<div class="bubble system">${escapeHtml(text)}</div>`;
  }
  if (m.role === "assistant") {
    const body = formatAssistantHtml(m.text, m.format, m.artifactPath, m.artifactUrl);
    if (!body && !mediaHtml) return "";
    const copyText = displayChatText(m.text);
    const actions = chatBubbleActionsHtml(copyText, messageId);
    const fmt =
      m.format === "plain" || m.format === "markdown" || m.format === "link"
        ? ` data-format="${escapeHtml(m.format)}"`
        : "";
    const grounding =
      m.webGrounding !== undefined && m.webGrounding !== null
        ? chatWebGroundingHtml(m.webGrounding)
        : "";
    return `<div class="bubble ${role}"${mid}${fmt}><div class="bubble-body">${body}${mediaHtml}</div>${grounding}${actions}</div>`;
  }
  const text = String(m.text || "");
  if (!text && !mediaHtml) return "";
  const actions = chatBubbleActionsHtml(text, messageId);
  return `<div class="bubble ${role}"${mid}><div class="bubble-body">${text ? escapeHtml(text) : ""}${mediaHtml}</div>${actions}</div>`;
}

const CHAT_SESSIONS_OPEN_KEY = "envoyhome.chatSessionsOpen";

function chatSessionsOpenPreferred() {
  try {
    const v = localStorage.getItem(CHAT_SESSIONS_OPEN_KEY);
    if (v === "0") return false;
    if (v === "1") return true;
  } catch {
    /* ignore */
  }
  return true;
}

function setChatSessionsOpenPreferred(open) {
  try {
    localStorage.setItem(CHAT_SESSIONS_OPEN_KEY, open ? "1" : "0");
  } catch {
    /* ignore */
  }
}

function chatPanelIconSvg(size = 16) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="9" y1="4" x2="9" y2="20"/></svg>`;
}

/** General Chats rail — ChatGPT-style: New chat + session list (replaces Recents). */
function chatSessionsRailHtml() {
  const archived = chatSessionsShowArchived;
  const head = archived
    ? `<div class="chat-sessions-head">
      <button type="button" class="chat-sessions-back" id="chat-sessions-back" title="${escapeHtml(t("chat.archivedBack"))}">
        <span aria-hidden="true">←</span>
        <span>${escapeHtml(t("chat.archivedTitle"))}</span>
      </button>
      <button type="button" class="chat-sessions-collapse" id="chat-sessions-collapse" title="${escapeHtml(t("chat.hideSessions"))}" aria-label="${escapeHtml(t("chat.hideSessions"))}">«</button>
    </div>`
    : `<div class="chat-sessions-head">
      <button type="button" class="chat-sessions-new" id="chat-new" title="${escapeHtml(t("chat.new"))}">
        <span class="chat-sessions-new-plus" aria-hidden="true">+</span>
        <span>${escapeHtml(t("chat.new"))}</span>
      </button>
      <button type="button" class="chat-sessions-collapse" id="chat-sessions-collapse" title="${escapeHtml(t("chat.hideSessions"))}" aria-label="${escapeHtml(t("chat.hideSessions"))}">«</button>
    </div>`;
  const foot = archived
    ? ""
    : `<div class="chat-sessions-foot">
      <button type="button" class="chat-sessions-archived" id="chat-sessions-archived" title="${escapeHtml(t("chat.archivedOpen"))}">
        ${chatArchiveIconSvg(14)}
        <span>${escapeHtml(t("chat.archivedOpen"))}</span>
      </button>
    </div>`;
  return `<aside class="chat-sessions${archived ? " is-archived-view" : ""}" id="chat-sessions" aria-label="${escapeHtml(t("nav.chat"))}">
    ${head}
    <div class="chat-sessions-list" id="chat-sessions-list">
      <p class="muted chat-sessions-empty">${escapeHtml(t("chat.sessionsLoading"))}</p>
    </div>
    ${foot}
  </aside>`;
}

function chatChromeHtml(isHome, currentTitle, sessionsCollapsed) {
  const rawTitle = isHome
    ? currentTitle || t("homeChat.title")
    : currentTitle || t("chat.untitled");
  const title = escapeHtml(rawTitle);
  const openBtn =
    !isHome && sessionsCollapsed
      ? `<button type="button" class="chat-sessions-open" id="chat-sessions-open" title="${escapeHtml(t("chat.showSessions"))}" aria-label="${escapeHtml(t("chat.showSessions"))}">${chatPanelIconSvg(15)}</button>`
      : "";
  // Home / Schedules: title only — delete messages one-by-one; no ⋯ / Remove chat.
  if (isHome) {
    return `<div class="chat-chrome">
    <div class="chat-chrome-left">
      <strong class="chat-chrome-title">${title}</strong>
    </div>
  </div>`;
  }
  const titleEl = `<button type="button" class="chat-chrome-title chat-chrome-title-edit" id="chat-rename" title="${escapeHtml(t("chat.renameAction"))}" aria-label="${escapeHtml(t("chat.renameAction"))}">${title}</button>
      <button type="button" class="secondary chat-chrome-btn chat-chrome-icon" id="chat-rename-icon" title="${escapeHtml(t("chat.renameAction"))}" aria-label="${escapeHtml(t("chat.renameAction"))}">${chatRenameIconSvg(15)}</button>`;
  return `<div class="chat-chrome">
    <div class="chat-chrome-left">
      ${openBtn}
      ${titleEl}
    </div>
    <div class="chat-chrome-actions">
      <div class="chat-trash-wrap">
        <button type="button" class="secondary chat-chrome-btn chat-chrome-icon" id="chat-trash" title="${escapeHtml(t("chat.trashMenu"))}" aria-label="${escapeHtml(t("chat.trashMenu"))}" aria-haspopup="true" aria-expanded="false">${chatMoreIconSvg(16)}</button>
        <div class="chat-menu chat-trash-menu" id="chat-trash-menu" hidden role="menu">
          ${chatMenuItemHtml({
            actionAttr: "data-trash-action",
            actionValue: "rename",
            label: t("chat.renameAction"),
            iconHtml: chatRenameIconSvg(15),
          })}
          ${chatMenuItemHtml({
            actionAttr: "data-trash-action",
            actionValue: "save-workflow",
            label: t("chat.saveWorkflowTurn"),
            iconHtml: chatArchiveIconSvg(15),
          })}
          ${chatMenuSepHtml()}
          ${chatMenuItemHtml({
            actionAttr: "data-trash-action",
            actionValue: "empty",
            label: t("chat.emptyAction"),
            iconHtml: chatEmptyIconSvg(15),
          })}
          ${chatMenuItemHtml({
            actionAttr: "data-trash-action",
            actionValue: "archive",
            label: t("chat.archiveAction"),
            iconHtml: chatArchiveIconSvg(15),
          })}
          ${chatMenuSepHtml()}
          ${chatMenuItemHtml({
            actionAttr: "data-trash-action",
            actionValue: "remove",
            label: t("chat.removeAction"),
            iconHtml: chatTrashIconSvg(15),
            danger: true,
          })}
        </div>
      </div>
    </div>
  </div>`;
}

/** Compact relative time for session list rows. */
function chatSessionRelativeTime(iso) {
  if (!iso) return "";
  const t0 = Date.parse(iso);
  if (!Number.isFinite(t0)) return "";
  const diffMs = Date.now() - t0;
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  const d = new Date(t0);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return sameYear ? `${m}/${day}` : `${d.getFullYear()}/${m}/${day}`;
}

function applyChatSessionsCollapsed(collapsed) {
  const page = document.querySelector(".chat-page-split");
  if (page) page.classList.toggle("is-sessions-collapsed", collapsed);
  setChatSessionsOpenPreferred(!collapsed);
}

/** Fill #chat-sessions-list from home.listSessions (general only). */
async function refreshChatSessionsRail(aid) {
  const listEl = document.getElementById("chat-sessions-list");
  if (!listEl || !aid) return;
  try {
    const archived = chatSessionsShowArchived;
    const rows = archived
      ? await listArchivedGeneralChatSessions(aid)
      : await listGeneralChatSessions(aid);
    if (!rows.length) {
      listEl.innerHTML = `<p class="muted chat-sessions-empty">${escapeHtml(
        archived ? t("chat.archivedEmpty") : t("chat.sessionsEmpty"),
      )}</p>`;
      return;
    }
    listEl.innerHTML = rows
      .map((s) => {
        const rawTitle = s.title || t("chat.untitled");
        const title = escapeHtml(rawTitle);
        const sid = escapeHtml(s.sessionId);
        const cur = s.sessionId === chatSessionId ? " is-current" : "";
        const when = chatSessionRelativeTime(s.updatedAt);
        const whenHtml = when
          ? `<span class="chat-session-item-meta">${escapeHtml(when)}</span>`
          : "";
        if (archived) {
          return `<div class="chat-session-row${cur}">
            <button type="button" class="chat-session-item" data-session-id="${sid}" data-archived="1" title="${title}">
              <span class="chat-session-item-title">${title}</span>
              ${whenHtml}
            </button>
            <div class="chat-session-more-wrap">
              <button type="button" class="chat-session-more" data-more-toggle="${sid}" title="${escapeHtml(t("chat.sessionMore"))}" aria-label="${escapeHtml(t("chat.sessionMore"))}" aria-haspopup="true" aria-expanded="false">${chatMoreIconSvg(16)}</button>
              <div class="chat-menu chat-session-more-menu" data-more-menu="${sid}" hidden role="menu">
                ${chatMenuItemHtml({
                  actionAttr: "data-unarchive-id",
                  actionValue: s.sessionId,
                  label: t("chat.unarchiveAction"),
                  iconHtml: chatUnarchiveIconSvg(16),
                })}
                ${chatMenuSepHtml()}
                ${chatMenuItemHtml({
                  actionAttr: "data-remove-id",
                  actionValue: s.sessionId,
                  label: t("chat.removeAction"),
                  iconHtml: chatTrashIconSvg(16),
                  danger: true,
                })}
              </div>
            </div>
          </div>`;
        }
        return `<div class="chat-session-row${cur}">
          <button type="button" class="chat-session-item" data-session-id="${sid}" title="${title}">
            <span class="chat-session-item-title">${title}</span>
            ${whenHtml}
          </button>
          <div class="chat-session-more-wrap">
            <button type="button" class="chat-session-more" data-more-toggle="${sid}" title="${escapeHtml(t("chat.sessionMore"))}" aria-label="${escapeHtml(t("chat.sessionMore"))}" aria-haspopup="true" aria-expanded="false">${chatMoreIconSvg(16)}</button>
            <div class="chat-menu chat-session-more-menu" data-more-menu="${sid}" hidden role="menu">
              ${chatMenuItemHtml({
                actionAttr: "data-rename-id",
                actionValue: s.sessionId,
                label: t("chat.renameAction"),
                iconHtml: chatRenameIconSvg(16),
                extraAttrs: `data-rename-title="${escapeHtml(rawTitle)}"`,
              })}
              ${chatMenuItemHtml({
                actionAttr: "data-archive-id",
                actionValue: s.sessionId,
                label: t("chat.archiveAction"),
                iconHtml: chatArchiveIconSvg(16),
              })}
              ${chatMenuSepHtml()}
              ${chatMenuItemHtml({
                actionAttr: "data-remove-id",
                actionValue: s.sessionId,
                label: t("chat.removeAction"),
                iconHtml: chatTrashIconSvg(16),
                danger: true,
              })}
            </div>
          </div>
        </div>`;
      })
      .join("");
  } catch (err) {
    listEl.innerHTML = `<p class="muted chat-sessions-empty">${escapeHtml(String(err?.message || err))}</p>`;
  }
}

function chatArchiveIconSvg(size = 14) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>`;
}

function chatRenameIconSvg(size = 14) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
}

function chatMoreIconSvg(size = 14) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="5" r="1.25" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.25" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.25" fill="currentColor" stroke="none"/></svg>`;
}

function closeChatSessionMoreMenus(exceptSid) {
  document.querySelectorAll("[data-more-menu]").forEach((menu) => {
    const sid = menu.getAttribute("data-more-menu");
    if (exceptSid && sid === exceptSid) return;
    menu.hidden = true;
    const toggle = document.querySelector(`[data-more-toggle="${sid}"]`);
    if (toggle) toggle.setAttribute("aria-expanded", "false");
  });
}

function bindChatSessionsRail(aid) {
  const listEl = document.getElementById("chat-sessions-list");
  if (!listEl || !aid) return;
  listEl.addEventListener("click", async (ev) => {
    const raw = /** @type {EventTarget | null} */ (ev.target);
    const el = raw instanceof Element ? raw : raw?.parentElement;
    const moreToggle = el?.closest?.("[data-more-toggle]");
    if (moreToggle) {
      ev.preventDefault();
      ev.stopPropagation();
      const sid = moreToggle.getAttribute("data-more-toggle");
      if (!sid) return;
      const menu = listEl.querySelector(`[data-more-menu="${sid}"]`);
      if (!menu) return;
      const open = menu.hidden;
      closeChatSessionMoreMenus(open ? sid : undefined);
      menu.hidden = !open;
      moreToggle.setAttribute("aria-expanded", open ? "true" : "false");
      return;
    }
    const ren = el?.closest?.("[data-rename-id]");
    if (ren) {
      ev.preventDefault();
      ev.stopPropagation();
      closeChatSessionMoreMenus();
      const sid = ren.getAttribute("data-rename-id");
      const cur = ren.getAttribute("data-rename-title") || "";
      if (!sid) return;
      const title = await promptRenameGeneralChat(aid, sid, cur);
      if (title) {
        await refreshChatSessionsRail(aid);
        const titleEl = document.querySelector(".chat-chrome-title");
        if (titleEl && sid === chatSessionId) titleEl.textContent = title;
      }
      return;
    }
    const arch = el?.closest?.("[data-archive-id]");
    if (arch) {
      ev.preventDefault();
      ev.stopPropagation();
      closeChatSessionMoreMenus();
      const sid = arch.getAttribute("data-archive-id");
      if (
        !sid ||
        !(await confirmDialog({
          title: t("chat.archiveAction"),
          body: t("chat.archiveConfirm"),
          okLabel: t("chat.archiveAction"),
        }))
      ) {
        return;
      }
      try {
        await archiveGeneralChatSession(aid, sid);
        if (!chatSessionId) await startNewGeneralChat(aid, { askName: false });
        await showView("chat");
        showToast(t("chat.archiveDone"), "ok");
      } catch (err) {
        showToast(String(err?.message || err), "err");
      }
      return;
    }
    const unarch = el?.closest?.("[data-unarchive-id]");
    if (unarch) {
      ev.preventDefault();
      ev.stopPropagation();
      closeChatSessionMoreMenus();
      const sid = unarch.getAttribute("data-unarchive-id");
      if (!sid) return;
      try {
        await unarchiveGeneralChatSession(aid, sid);
        showToast(t("chat.unarchiveDone"), "ok");
        await refreshChatSessionsRail(aid);
      } catch (err) {
        showToast(String(err?.message || err), "err");
      }
      return;
    }
    const rem = el?.closest?.("[data-remove-id]");
    if (rem) {
      ev.preventDefault();
      ev.stopPropagation();
      closeChatSessionMoreMenus();
      const sid = rem.getAttribute("data-remove-id");
      if (
        !sid ||
        !(await confirmDialog({
          title: t("chat.removeAction"),
          body: t("chat.removeConfirm"),
          okLabel: t("chat.removeAction"),
          danger: true,
        }))
      ) {
        return;
      }
      try {
        await removeGeneralChatSession(aid, sid);
        if (!chatSessionId) await startNewGeneralChat(aid, { askName: false });
        if (chatSessionsShowArchived) await refreshChatSessionsRail(aid);
        else await showView("chat");
        showToast(t("chat.removeDone"), "ok");
      } catch (err) {
        showToast(String(err?.message || err), "err");
      }
      return;
    }
    const btn = el?.closest?.("[data-session-id]");
    if (!btn) return;
    closeChatSessionMoreMenus();
    const sid = btn.getAttribute("data-session-id");
    if (!sid) return;
    try {
      if (btn.getAttribute("data-archived") === "1") {
        await unarchiveGeneralChatSession(aid, sid);
        chatSessionsShowArchived = false;
      } else if (sid === chatSessionId) {
        return;
      }
      await selectGeneralChatSession(aid, sid);
      await showView("chat");
    } catch (err) {
      showToast(String(err?.message || err), "err");
    }
  });
  if (!listEl.dataset.moreOutsideBound) {
    listEl.dataset.moreOutsideBound = "1";
    document.addEventListener("mousedown", (ev) => {
      const target = ev.target;
      if (!(target instanceof Element)) return;
      if (target.closest(".chat-session-more-wrap")) return;
      closeChatSessionMoreMenus();
    });
  }
}

/** Pin the chat log to the latest bubble (layout often settles one frame later). */
function scrollChatLogToEnd(logEl) {
  if (!logEl) return;
  const pin = () => {
    logEl.scrollTop = logEl.scrollHeight;
    const last = logEl.lastElementChild;
    if (last && typeof last.scrollIntoView === "function") {
      try {
        last.scrollIntoView({ block: "end", behavior: "instant" });
      } catch {
        last.scrollIntoView(false);
      }
    }
  };
  pin();
  requestAnimationFrame(() => {
    pin();
    requestAnimationFrame(pin);
  });
}

/** Update #chat-log in place — avoid full showView (nested rebuild races wipe the thread). */
function renderChatLogDom(log, emptyKey) {
  const logEl = document.getElementById("chat-log");
  if (!logEl) return false;
  const planChip = sessionPlanChipHtml(chatSessionPlan);
  logEl.innerHTML = `${planChip}${chatThreadHtml(log, chatPendingApprovals, emptyKey)}`;
  scrollChatLogToEnd(logEl);
  if (chatPendingApprovals.length) {
    bindApprovalActions(logEl, chatPendingApprovals, () => showView(activeView));
  }
  if (chatPendingSchedule) {
    bindScheduleCardActions(logEl, () => showView(activeView));
  }
  if (chatPendingChoices.length) {
    bindChoiceCardActions(logEl, () => showView(activeView));
    scrollChoiceCardIntoView(logEl);
  }
  return true;
}

function refreshOpenChatView() {
  if (!isChatSurface(activeView)) return;
  const purpose = purposeForView(activeView);
  const log = chatLogForPurpose(purpose);
  const emptyKey = emptyKeyForPurpose(purpose);
  if (!renderChatLogDom(log, emptyKey)) {
    void showView(activeView);
  }
}

/**
 * Prefix of the attach block from daemon appendMediaToUserText.
 * Match by prefix so wording after the semicolon can evolve (§9.5a extract hint).
 */
const CHAT_ATTACH_TRANSCRIPT_PREFIX =
  "[Attached files — paths are under the account sandbox `files/`";

/**
 * Split transcript user text into display body + media chips.
 * Prefers structured `media[]` on the line; falls back to parsing the attach block.
 * @param {string} text
 * @param {unknown} rawMedia
 */
function displayUserTranscript(text, rawMedia) {
  /** @type {Array<{ kind: string, uri: string, fileName?: string, mimeType?: string, bytes?: number }>} */
  let media = [];
  if (Array.isArray(rawMedia)) {
    for (const item of rawMedia) {
      if (!item || typeof item !== "object") continue;
      const uri = typeof item.uri === "string" ? item.uri : "";
      const kind = typeof item.kind === "string" ? item.kind : "file";
      if (!uri) continue;
      media.push({
        kind,
        uri,
        ...(typeof item.fileName === "string" ? { fileName: item.fileName } : {}),
        ...(typeof item.mimeType === "string" ? { mimeType: item.mimeType } : {}),
        ...(typeof item.bytes === "number" ? { bytes: item.bytes } : {}),
      });
    }
  }
  let body = text;
  const markerIdx = text.indexOf(CHAT_ATTACH_TRANSCRIPT_PREFIX);
  if (markerIdx >= 0) {
    body = text.slice(0, markerIdx).trim();
    if (media.length === 0) {
      const afterPrefix = text.slice(markerIdx);
      const nl = afterPrefix.indexOf("\n");
      const block = nl >= 0 ? afterPrefix.slice(nl + 1) : "";
      for (const line of block.split("\n")) {
        const m = line.match(/^- (.+?) \((\w+)(?:, [^)]*)?\) · path `([^`]+)`/);
        if (!m) continue;
        media.push({ fileName: m[1], kind: m[2], uri: m[3] });
      }
    }
  }
  if (!body && media.length) body = t("chat.attachedOnly");
  return { text: body, media };
}

/** Merge daemon transcript into the in-memory log (source of truth after a turn). */
async function hydrateChatLogFromTranscript(accountIdVal, sessionId, log, epoch) {
  if (!accountIdVal || !sessionId) return false;
  try {
    const ans = await rpc("home.getTranscript", {
      accountId: accountIdVal,
      sessionId,
    });
    if (ans.error) {
      console.warn("getTranscript failed", ans.error);
      return false;
    }
    // A newer optimistic send happened while we awaited — do not wipe it.
    if (epoch !== undefined && epoch !== chatTranscriptEpoch) return false;
    const messages = ans.result?.messages;
    if (!Array.isArray(messages) || messages.length === 0) return false;
    const next = [];
    for (const m of messages) {
      const role =
        m.role === "assistant" || m.role === "system" || m.role === "user" ? m.role : null;
      const text =
        typeof m.text === "string" ? m.text : typeof m.content === "string" ? m.content : "";
      if (!role || !text) continue;
      /** @type {{ role: string, text: string, turnId?: string, messageId?: string, media?: Array<{ kind: string, uri: string, fileName?: string }> }} */
      let row;
      if (role === "user") {
        const parsed = displayUserTranscript(text, m.media);
        if (!parsed.text && !(parsed.media && parsed.media.length)) continue;
        row = { role, text: parsed.text };
        if (parsed.media.length) row.media = parsed.media;
      } else {
        // Keep raw assistant text (incl. <think>) so the UI can collapse/expand it.
        if (!text) continue;
        row = { role, text };
        if (m.format === "plain" || m.format === "markdown" || m.format === "link") {
          row.format = m.format;
        }
        if (typeof m.artifactPath === "string" && m.artifactPath) {
          row.artifactPath = m.artifactPath;
        }
        if (typeof m.artifactUrl === "string" && m.artifactUrl) {
          row.artifactUrl = m.artifactUrl;
        }
      }
      if (typeof m.turnId === "string" && m.turnId) row.turnId = m.turnId;
      if (typeof m.messageId === "string" && m.messageId) row.messageId = m.messageId;
      if (m.webGrounding && typeof m.webGrounding === "object") {
        row.webGrounding = m.webGrounding;
      }
      next.push(row);
    }
    if (next.length === 0) return false;
    if (epoch !== undefined && epoch !== chatTranscriptEpoch) return false;
    log.length = 0;
    log.push(...next);
    return true;
  } catch (err) {
    console.warn("hydrateChatLogFromTranscript", err);
    return false;
  }
}

/** Wait until transcript gains a *new* assistant line for this turn (or timeout). */
async function waitForAssistantReply(accountIdVal, sessionId, log, timeoutMs = 90_000) {
  const started = Date.now();
  let delay = 400;
  // Prior turns already have assistants — must wait for one more, not the first ever.
  const assistantsAtStart = log.filter((m) => m.role === "assistant").length;
  const thinking = t("chat.thinking");
  while (Date.now() - started < timeoutMs) {
    await hydrateChatLogFromTranscript(accountIdVal, sessionId, log);
    clearThinkingPlaceholders(log);
    const assistantsNow = log.filter((m) => m.role === "assistant").length;
    if (assistantsNow > assistantsAtStart) {
      refreshOpenChatView();
      return true;
    }
    // Hydrate drops the optimistic "thinking" row — put it back while we wait.
    if (!log.some((m) => m.role === "system" && m.text === thinking)) {
      log.push({ role: "system", text: thinking });
    }
    refreshOpenChatView();
    await new Promise((r) => setTimeout(r, delay));
    delay = Math.min(delay + 200, 2000);
  }
  clearThinkingPlaceholders(log);
  const assistantsNow = log.filter((m) => m.role === "assistant").length;
  if (assistantsNow <= assistantsAtStart) {
    log.push({ role: "system", text: t("chat.turnTimedOut") });
  }
  refreshOpenChatView();
  return assistantsNow > assistantsAtStart;
}

function wsUrl() {
  return localStorage.getItem("envoyhome.wsUrl") || DEFAULT_WS;
}

function accountId() {
  return localStorage.getItem("envoyhome.accountId") || "";
}

function chatSessionStorageKey(aid, purpose) {
  const slot =
    purpose === "home" ? "homeChat" : purpose === "schedules" ? "schedulesChat" : "chat";
  return `envoyhome.${slot}SessionId.${aid}`;
}

function loadStoredChatSessionId(aid, purpose) {
  if (!aid) return "";
  try {
    return localStorage.getItem(chatSessionStorageKey(aid, purpose)) || "";
  } catch {
    return "";
  }
}

function storeChatSessionId(aid, purpose, sessionId) {
  if (!aid || !sessionId) return;
  try {
    localStorage.setItem(chatSessionStorageKey(aid, purpose), sessionId);
  } catch {
    /* ignore quota */
  }
}

function clearStoredChatSessionIds(aid) {
  if (!aid) return;
  try {
    localStorage.removeItem(chatSessionStorageKey(aid, "general"));
    localStorage.removeItem(chatSessionStorageKey(aid, "home"));
    localStorage.removeItem(chatSessionStorageKey(aid, "schedules"));
  } catch {
    /* ignore */
  }
}

function setAccountId(id) {
  const prev = localStorage.getItem("envoyhome.accountId") || "";
  if (prev && prev !== id) {
    clearStoredChatSessionIds(prev);
    // Do not keep another profile's document open in the Chat pane.
    closeChatDocPane();
  }
  localStorage.setItem("envoyhome.accountId", id);
  chatSessionId = "";
  homeChatSessionId = "";
  schedulesChatSessionId = "";
  chatLog.length = 0;
  homeChatLog.length = 0;
  schedulesChatLog.length = 0;
}

async function refreshHaHomeChatReady() {
  try {
    const [haSt, mqttSt] = await Promise.all([
      rpc("home.getChannelStatus", { id: "homeassistant" }).catch(() => null),
      rpc("home.getChannelStatus", { id: "mqtt" }).catch(() => null),
    ]);
    haHomeChatReady =
      haSt?.result?.ready === true || mqttSt?.result?.ready === true;
  } catch {
    haHomeChatReady = false;
  }
  if (!haHomeChatReady && activeView === "homeChat") {
    activeView = "chat";
  }
}

function setConnChrome(state, title, sub, detailText) {
  const dot = document.querySelector(".conn-dot");
  const titleEl = document.getElementById("conn-title");
  const subEl = document.getElementById("conn-sub");
  const out = document.getElementById("status-out");
  if (dot) dot.dataset.state = state;
  if (titleEl) titleEl.textContent = title;
  if (subEl) subEl.textContent = sub;
  if (out && detailText != null) out.textContent = detailText;
}

/** @deprecated use setConnChrome — kept for call sites */
function setStatus(text) {
  const out = document.getElementById("status-out");
  if (out) out.textContent = text;
}

let toastTimer = 0;
/** @type {string | null} */
let pendingWorkflowOpenId = null;

function showToast(message, kind = "ok") {
  const el = document.getElementById("toast");
  if (!el) return;
  el.hidden = false;
  el.className = `toast ${kind === "err" ? "err" : "ok"}`;
  el.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 4200);
}

/** Workflow save toast with one-tap open in Workflows editor. */
function showWorkflowSavedToast(message, workflowId) {
  const el = document.getElementById("toast");
  if (!el || !workflowId) {
    showToast(message, "ok");
    return;
  }
  el.hidden = false;
  el.className = "toast ok toast-with-action";
  el.replaceChildren();
  const text = document.createElement("span");
  text.className = "toast-text";
  text.textContent = message;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "toast-action";
  btn.textContent = t("chat.openWorkflow");
  btn.addEventListener("click", () => {
    el.hidden = true;
    void openWorkflowInEditor(workflowId);
  });
  el.append(text, btn);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 6500);
}

async function openWorkflowInEditor(workflowId) {
  const wid = String(workflowId || "").trim();
  if (!wid) return;
  pendingWorkflowOpenId = wid;
  await showView("workflows");
}

/**
 * Confirm explicit save from chat; optional keyword phrase in YAML.
 * @returns {Promise<{ ok: boolean, suggestKeyword?: boolean }>}
 */
function saveWorkflowFromTurnDialog() {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop wf-prompt-backdrop";
    backdrop.setAttribute("role", "presentation");
    let closed = false;
    let suggestKeyword = false;
    backdrop.innerHTML = `
      <div class="modal-card wf-prompt-card confirm-dialog-card" role="dialog" aria-modal="true" aria-labelledby="save-wf-turn-title">
        <h2 id="save-wf-turn-title">${escapeHtml(t("chat.saveWorkflowTurnConfirmTitle"))}</h2>
        <div class="confirm-dialog-copy">
          <p class="confirm-dialog-body">${escapeHtml(t("chat.saveWorkflowTurnConfirmBody"))}</p>
          <label class="row save-wf-keyword-row">
            <input type="checkbox" id="save-wf-suggest-keyword" />
            <span>${escapeHtml(t("chat.saveWorkflowSuggestKeyword"))}</span>
          </label>
        </div>
        <div class="row wf-prompt-actions">
          <button type="button" class="secondary" data-confirm-cancel>${escapeHtml(t("workflows.cancel"))}</button>
          <button type="button" data-confirm-ok>${escapeHtml(t("chat.saveWorkflowTurn"))}</button>
        </div>
      </div>`;
    const finish = (value) => {
      if (closed) return;
      closed = true;
      document.removeEventListener("keydown", onKeydown, true);
      backdrop.remove();
      resolve(value);
    };
    const onKeydown = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        finish({ ok: false });
      }
    };
    backdrop.querySelector("#save-wf-suggest-keyword")?.addEventListener("change", (ev) => {
      const t0 = /** @type {HTMLInputElement} */ (ev.target);
      suggestKeyword = t0.checked;
    });
    backdrop.querySelector("[data-confirm-cancel]")?.addEventListener("click", () =>
      finish({ ok: false }),
    );
    backdrop.querySelector("[data-confirm-ok]")?.addEventListener("click", () => {
      const cb = backdrop.querySelector("#save-wf-suggest-keyword");
      const checked = cb instanceof HTMLInputElement ? cb.checked : suggestKeyword;
      finish({ ok: true, suggestKeyword: checked });
    });
    backdrop.addEventListener("click", (ev) => {
      if (ev.target === backdrop) finish({ ok: false });
    });
    document.addEventListener("keydown", onKeydown, true);
    document.body.appendChild(backdrop);
    backdrop.querySelector("#save-wf-suggest-keyword")?.focus();
  });
}

/** User-chosen host:port tokens — same band as daemon `normalizeUserPairingToken`. */
const USER_PAIRING_TOKEN_MIN_LEN = 8;
const USER_PAIRING_TOKEN_MAX_LEN = 10;
const USER_PAIRING_TOKEN_RE = /^[A-Za-z0-9]+$/;

function normalizeUserPairingToken(raw) {
  const token = String(raw || "").trim();
  if (token.length < USER_PAIRING_TOKEN_MIN_LEN || token.length > USER_PAIRING_TOKEN_MAX_LEN) {
    return { ok: false, reason: "length" };
  }
  if (!USER_PAIRING_TOKEN_RE.test(token)) return { ok: false, reason: "charset" };
  return { ok: true, token };
}

/** `host:port` from a ws:// URL authority (EnvoyCoder PairingSection.hostPortOf). */
function hostPortOf(url) {
  const text = String(url || "").trim();
  if (!text) return undefined;
  const authority = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i.exec(text)?.[1];
  return authority || undefined;
}

function readPairingLink(uri) {
  let params;
  try {
    params = new URL(uri).searchParams;
  } catch {
    params = new URLSearchParams();
  }
  const token = params.get("token")?.trim();
  return {
    address: hostPortOf(params.get("wsUrl")),
    lanAddress: hostPortOf(params.get("lanWsUrl")),
    token: token || undefined,
  };
}

async function copyText(value) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

async function renderPairingQrHtml(uri) {
  try {
    const dataUrl = await QRCode.toDataURL(uri, { width: 512, margin: 2, errorCorrectionLevel: "M" });
    return `<img id="pairing-qr" class="pairing-qr" alt="${escapeHtml(t("pairing.qrAlt"))}" src="${dataUrl}" width="512" height="512" />`;
  } catch (err) {
    return `<p class="muted" role="alert">${escapeHtml(
      t("pairing.qrUnavailable", { error: err instanceof Error ? err.message : String(err) }),
    )}</p>`;
  }
}

function pairingInviteAccountId() {
  return inviteAccountId || accountId() || "";
}

/** Primary QR must carry mesh peer id + bootstrap (relay/circuit) fields. */
function pairingUriHasMeshBootstrap(uri) {
  try {
    const u = new URL(uri);
    // Compressed `pairing=` blob already embeds homeNodePeerId + bootstrapPeers.
    if (u.searchParams.get("pairing")) return true;
    const peer = u.searchParams.get("homeNodePeerId");
    const boot = u.searchParams.get("bootstrapPeers");
    // Peer id alone is not enough off-LAN — need at least one bootstrap multiaddr.
    return Boolean(peer && boot && String(boot).trim().length > 0);
  } catch {
    /* ignore */
  }
  return false;
}

async function mintPairingCode(input = {}) {
  const params = {
    deviceLabel: input.deviceLabel || "Phone",
  };
  if (input.host) params.host = input.host;
  if (input.token) params.token = input.token;
  if (input.fresh === true) params.fresh = true;
  const bindId =
    typeof input.accountId === "string" && input.accountId
      ? input.accountId
      : pairingInviteAccountId();
  if (bindId) params.accountIds = [bindId];
  // Scan QR path (no typed token) requires mesh hosting — LAN-only URIs cause
  // "pairing has no dial target" off-LAN on the phone.
  const requireMesh = !params.token;
  if (requireMesh) {
    try {
      const mesh = await rpc("home.meshStatus").catch(() => null);
      const kind = mesh?.result?.mesh?.kind ?? mesh?.result?.kind;
      if (kind !== "hosting") {
        return { ok: false, message: t("pairing.qrMeshRequired") };
      }
    } catch {
      return { ok: false, message: t("pairing.qrMeshRequired") };
    }
  }
  try {
    const ans = await rpc("home.mintPairing", params);
    if (ans.error || !ans.result?.uri) {
      return { ok: false, message: errMsg(ans) || t("pairing.mintFailed") };
    }
    const uri = String(ans.result.uri);
    if (requireMesh && !pairingUriHasMeshBootstrap(uri)) {
      return { ok: false, message: t("pairing.qrMeshRequired") };
    }
    return {
      ok: true,
      uri,
      deviceId: ans.result.device?.deviceId ? String(ans.result.device.deviceId) : undefined,
      accountId: bindId || undefined,
    };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

function profileOptionsHtml(selectedId, accounts) {
  return accounts
    .map(
      (a) =>
        `<option value="${escapeHtml(a.accountId)}"${
          a.accountId === selectedId ? " selected" : ""
        }>${escapeHtml(a.displayName || a.accountId)}</option>`,
    )
    .join("");
}

let wsReconnectDelayMs = 2000;

function connect() {
  if (sock && (sock.readyState === WebSocket.OPEN || sock.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const url = wsUrl();
  setConnChrome("connecting", t("conn.connecting"), url, `${t("conn.connecting")} ${url}`);
  sock = new WebSocket(url);
  sock.onopen = async () => {
    wsReconnectDelayMs = 2000;
    setConnChrome("ok", t("conn.connected"), url, `${t("conn.connected")} ${url}`);
    try {
      await rpc("home.subscribe", {
        events: [
          "home:turn-started",
          "home:turn-delta",
          "home:turn-finished",
          "home:approval-needed",
          "home:approval-resolved",
          "home:learn-proposed",
          "home:local-model-download",
          "home:embed-model-download",
          "home:strata-progress",
          "home:workflow-step",
          "home:workflow-finished",
          "home:schedule-proposed",
          "home:schedule-proposal-closed",
          "home:choice-needed",
          "home:choice-resolved",
          "home:session-plan",
          "home:route-decided",
        ],
      });
      for (const event of [
        "home:turn-finished",
        "home:turn-delta",
        "home:approval-needed",
        "home:approval-resolved",
        "home:learn-proposed",
        "home:local-model-download",
        "home:embed-model-download",
        "home:strata-progress",
        "home:workflow-step",
        "home:workflow-finished",
        "home:schedule-proposed",
        "home:schedule-proposal-closed",
        "home:choice-needed",
        "home:choice-resolved",
        "home:session-plan",
        "home:route-decided",
      ]) {
        await rpc("on", { event }).catch(() => undefined);
      }
      const hello = await rpc("home.hello");
      const health = await rpc("home.health");
      const svc = await rpc("home.getServiceStatus");
      await refreshHaHomeChatReady();
      renderNav(activeView);
      const h = hello.result ?? hello;
      const healthOk = (health.result ?? health)?.ok === true;
      const product = h?.product || t("app.name");
      const ver = h?.version || "";
      setConnChrome(
        healthOk ? "ok" : "bad",
        healthOk ? t("conn.ready", { product }) : t("conn.degraded", { product }),
        ver ? `v${ver} · ${url}` : url,
        JSON.stringify(
          { wsUrl: url, hello: h, health: health.result ?? health, service: svc.result ?? svc },
          null,
          2,
        ),
      );
    } catch (err) {
      setConnChrome(
        "bad",
        t("conn.rpcFailed"),
        url,
        t("conn.rpcFailedDetail", {
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
    await showView(activeView);
  };
  sock.onmessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.id != null && pending.has(msg.id)) {
      const { resolve } = pending.get(msg.id);
      pending.delete(msg.id);
      resolve(msg);
      return;
    }
    const name = msg.event || msg.method;
    if (typeof name === "string" && name.startsWith("home:")) {
      const data = msg.params ?? msg.data;
      liveEvents.unshift({ at: new Date().toISOString(), event: name, data });
      if (liveEvents.length > 40) liveEvents.length = 40;
      if (name === "home:turn-delta" && data?.kind === "text" && data?.text) {
        const raw = String(data.text);
        const log = chatLogForSession(data.sessionId);
        const turnId = typeof data.turnId === "string" && data.turnId ? data.turnId : undefined;
        if (turnId && chatStaleTurnIds.has(turnId)) {
          /* Cancelled/superseded — ignore. */
        } else if (
          turnId &&
          data.sessionId &&
          chatExpectedTurnBySession.has(String(data.sessionId)) &&
          chatExpectedTurnBySession.get(String(data.sessionId)) !== turnId
        ) {
          /* Delta for an older turn while a newer one is expected. */
        } else if (!log) {
          /* Event for a session that is not open — ignore (no cross-thread bleed). */
        } else {
          clearThinkingPlaceholders(log);
          // Avoid duplicate bubbles if hydrate already loaded this text.
          const last = log[log.length - 1];
          const fmt =
            data.format === "plain" || data.format === "markdown" || data.format === "link"
              ? data.format
              : undefined;
          const artifactPath =
            typeof data.artifactPath === "string" && data.artifactPath
              ? data.artifactPath
              : undefined;
          const artifactUrl =
            typeof data.artifactUrl === "string" && data.artifactUrl
              ? data.artifactUrl
              : undefined;
          if (last && last.role === "assistant" && turnId && last.turnId === turnId) {
            // Same turn — append chunk (token streaming) or replace if identical re-emit.
            // `link` + artifactPath replaces the bubble (thin-client spill after stream).
            if (fmt === "link" && artifactPath) {
              last.text = raw;
            } else if (raw.startsWith(last.text)) last.text = raw;
            else if (!last.text.endsWith(raw)) last.text += raw;
            if (fmt) last.format = fmt;
            if (artifactPath) last.artifactPath = artifactPath;
            if (artifactUrl) last.artifactUrl = artifactUrl;
          } else if (!(last && last.role === "assistant" && last.text === raw)) {
            /** @type {{ role: string, text: string, turnId?: string, format?: string, artifactPath?: string, artifactUrl?: string }} */
            const row = { role: "assistant", text: raw };
            if (turnId) row.turnId = turnId;
            if (fmt) row.format = fmt;
            if (artifactPath) row.artifactPath = artifactPath;
            if (artifactUrl) row.artifactUrl = artifactUrl;
            log.push(row);
          }
          refreshOpenChatView();
        }
      }
          if (name === "home:workflow-step" && data?.nodeId && wfDemoLive) {
        if (wfDemoLive.runId && data.runId && data.runId !== wfDemoLive.runId) {
          /* other run */
        } else if (!wfDemoLive.workflowId || data.workflowId === wfDemoLive.workflowId) {
          if (typeof data.runId === "string") wfDemoLive.runId = data.runId;
          const canvas = wfDemoCanvases.get(wfDemoLive.sampleKey);
          if (canvas) {
            if (data.phase === "started") canvas.setNodeRunState(data.nodeId, "running");
            else if (data.phase === "finished") {
              canvas.setNodeRunState(data.nodeId, data.ok === false ? "fail" : "ok");
            }
          }
          const panel = document.getElementById(`wf-run-${wfDemoLive.sampleKey}`);
          if (panel && !panel.hidden) {
            let status =
              data.phase === "started"
                ? t("workflows.howtoRunStepStarted", { id: data.nodeId })
                : data.ok === false
                  ? t("workflows.howtoRunStepFail", { id: data.nodeId })
                  : t("workflows.howtoRunStepOk", { id: data.nodeId });
            if (data.phase === "finished" && data.ok === false && data.detail) {
              status = `${status} — ${String(data.detail).slice(0, 160)}`;
            }
            const logEl = panel.querySelector(".wf-demo-run-log");
            if (logEl) {
              const li = document.createElement("li");
              li.className = data.phase === "started" ? "is-running" : data.ok === false ? "is-fail" : "is-ok";
              li.textContent = status;
              logEl.appendChild(li);
              li.scrollIntoView({ block: "nearest", behavior: "smooth" });
            }
          }
        }
      }
      if (name === "home:workflow-finished" && wfDemoLive) {
        if (!wfDemoLive.runId || data?.runId === wfDemoLive.runId) {
          const panel = document.getElementById(`wf-run-${wfDemoLive.sampleKey}`);
          const headline = panel?.querySelector(".wf-demo-run-status");
          if (headline) {
            headline.textContent =
              data?.ok === false
                ? t("workflows.howtoRunFinishedFail")
                : t("workflows.howtoRunFinishedOk");
            headline.className =
              data?.ok === false ? "wf-demo-run-status is-fail" : "wf-demo-run-status is-ok";
          }
        }
      }
      if (name === "home:route-decided") {
        void applyChatRouteDecided(data);
      }
      if (name === "home:turn-finished") {
        const sid = typeof data?.sessionId === "string" ? data.sessionId : "";
        const finishedTurn =
          typeof data?.turnId === "string" && data.turnId ? data.turnId : "";
        if (finishedTurn && chatStaleTurnIds.has(finishedTurn)) {
          chatStaleTurnIds.delete(finishedTurn);
          // Do not clear busy — a newer turn may be in flight for this session.
        } else if (
          finishedTurn &&
          sid &&
          chatExpectedTurnBySession.has(sid) &&
          chatExpectedTurnBySession.get(sid) !== finishedTurn
        ) {
          /* Superseded finish — ignore. */
        } else {
          const log = chatLogForSession(sid);
          if (!log) {
            /* Finished for a session that is not open — still clear busy if set. */
            if (sid) {
              markChatTurnInFlight(sid, false);
              chatExpectedTurnBySession.delete(sid);
            }
          } else {
            clearThinkingPlaceholders(log);
            const aid = accountId();
            const epoch = chatTranscriptEpoch;
            void (async () => {
              try {
                await hydrateChatLogFromTranscript(aid, sid, log, epoch);
                if (data?.webGrounding && finishedTurn) {
                  attachWebGroundingToLog(log, finishedTurn, data.webGrounding);
                }
                if (data?.status === "error") {
                  log.push({ role: "system", text: t("chat.turnFailed") });
                  showToast(t("chat.turnFailed"), "err");
                }
                if (sid && finishedTurn && data?.status === "ok") {
                  chatLastFinishedTurnBySession.set(sid, {
                    turnId: finishedTurn,
                    ...(typeof data.workflowSavedId === "string"
                      ? { workflowSavedId: data.workflowSavedId }
                      : {}),
                  });
                }
                if (typeof data?.workflowSavedId === "string" && data.workflowSavedId) {
                  showWorkflowSavedToast(
                    t("chat.workflowAutoSaved", { id: data.workflowSavedId }),
                    data.workflowSavedId,
                  );
                }
                if (
                  isChatSurface(activeView) &&
                  sid === readChatSessionId(purposeForView(activeView))
                ) {
                  await refreshChatPendingSchedule(sid);
                  await refreshChatPendingChoices(sid);
                  // Re-predict after turn so cloud-fallback chip clears when local recovers.
                  await seedChatRouteChip(aid, { force: true });
                  patchChatUsingChip();
                }
                refreshOpenChatView();
                if (activeView === "chat" && aid && sid === chatSessionId) {
                  void refreshChatSessionsRail(aid);
                  const titleEl = document.querySelector(".chat-chrome-title");
                  if (titleEl) {
                    void currentGeneralChatTitle(aid).then((title) => {
                      if (titleEl.isConnected) titleEl.textContent = title;
                    });
                  }
                }
              } finally {
                // Only clear busy if this finish is still the expected turn.
                if (
                  sid &&
                  (!finishedTurn ||
                    !chatExpectedTurnBySession.has(sid) ||
                    chatExpectedTurnBySession.get(sid) === finishedTurn)
                ) {
                  markChatTurnInFlight(sid, false);
                  if (finishedTurn) chatExpectedTurnBySession.delete(sid);
                }
              }
            })();
          }
        }
      }
      if (name === "home:approval-needed" || name === "home:approval-resolved") {
        if (name === "home:approval-needed") {
          showToast(t("approvals.neededToast"), "ok");
          if (!isChatSurface(activeView)) {
            void showView("chat");
          }
        }
        void (async () => {
          const aid = accountId();
          if (!aid) return;
          const ap = await rpc("home.listApprovals", { accountId: aid }).catch(() => null);
          chatPendingApprovals = ap?.result?.approvals || [];
          if (isChatSurface(activeView)) refreshOpenChatView();
        })();
      }
      if (name === "home:schedule-proposed" && data?.proposalId) {
        const purpose = purposeForView(activeView);
        const sid = readChatSessionId(purpose);
        if (!data.sessionId || data.sessionId === sid) {
          chatPendingSchedule = {
            proposalId: String(data.proposalId),
            resolvedLocal: String(data.resolvedLocal || ""),
            ...(data.expiresAt ? { expiresAt: String(data.expiresAt) } : {}),
            ...(data.message ? { message: String(data.message) } : {}),
            ...(data.name ? { name: String(data.name) } : {}),
          };
          if (isChatSurface(activeView)) refreshOpenChatView();
        }
      }
      if (name === "home:schedule-proposal-closed" && data?.proposalId) {
        if (chatPendingSchedule?.proposalId === data.proposalId) {
          chatPendingSchedule = null;
          if (isChatSurface(activeView)) refreshOpenChatView();
        }
      }
      if (name === "home:choice-needed" && data?.id) {
        const purpose = purposeForView(activeView);
        const sid = readChatSessionId(purpose);
        if (sid && data.sessionId === sid) {
          chatPendingChoices = [
            ...chatPendingChoices.filter((c) => c.id !== data.id),
            data,
          ];
          if (isChatSurface(activeView)) refreshOpenChatView();
        }
      }
      if (name === "home:choice-resolved" && data?.id) {
        const before = chatPendingChoices.length;
        chatPendingChoices = chatPendingChoices.filter((c) => c.id !== data.id);
        if (before !== chatPendingChoices.length && isChatSurface(activeView)) {
          refreshOpenChatView();
        }
      }
      if (name === "home:session-plan" && data?.sessionId) {
        const purpose = purposeForView(activeView);
        const sid = readChatSessionId(purpose);
        if (sid && data.sessionId === sid) {
          chatSessionPlan =
            data.phase === "done"
              ? null
              : {
                  planId: String(data.planId || ""),
                  phase: String(data.phase || ""),
                  entries: Array.isArray(data.entries) ? data.entries : [],
                  hopCount: Number(data.hopCount) || 0,
                  hopBudget: Number(data.hopBudget) || 0,
                  needsWriteConfirm: data.needsWriteConfirm === true,
                };
          if (isChatSurface(activeView)) refreshOpenChatView();
        }
      }
      if (
        (name === "home:local-model-download" || name === "home:embed-model-download") &&
        data?.fileName
      ) {
        patchDownloadProgressDom(data, name === "home:embed-model-download" ? "embed" : "local");
      }
      if (name === "home:strata-progress") {
        const done =
          data?.status === "done" || data?.status === "failed" || data?.status === "cancelled";
        if (llmTab !== "local") {
          if (done) void refreshLocalWhenStrataIdle();
          return;
        }
        // Live phase updates without rebuilding the Local Model page.
        if (done) {
          lastStrataStatusPatch = null;
          // Progress "done" races ahead of operationInProgress clearing — wait for idle.
          void refreshLocalWhenStrataIdle();
          refreshLlmModelsTabIfNeeded();
        } else if (document.getElementById("le-strata-card")) {
          // Prefer daemon `phase` (authoritative); stage alone mis-labels model→starting.
          const phase =
            typeof data?.phase === "string" && data.phase
              ? data.phase
              : data?.stage === "cli"
                ? "installing-cli"
                : data?.status === "starting" ||
                    data?.stage === "engine" ||
                    data?.stage === "use-now"
                  ? "starting"
                  : data?.stage === "model"
                    ? "downloading-model"
                    : undefined;
          const familyId =
            typeof data?.familyId === "string" && data.familyId
              ? data.familyId
              : undefined;
          const dlPhase =
            data?.status === "preparing"
              ? "preparing"
              : data?.status === "starting"
                ? "starting"
                : data?.status === "fallback"
                  ? "fallback"
                  : data?.status === "finalizing"
                    ? "finalizing"
                    : data?.status === "progress" || typeof data?.fraction === "number"
                      ? "downloading-model"
                      : undefined;
          const dlSource =
            typeof data?.source === "string" && data.source.trim()
              ? data.source.trim()
              : undefined;
          // Merge onto last download so a progress tick cannot wipe fallback/source.
          const prevDl =
            lastStrataStatusPatch?.download &&
            typeof lastStrataStatusPatch.download === "object"
              ? lastStrataStatusPatch.download
              : {};
          const downloadPatch =
            typeof data?.fraction === "number" || familyId || dlPhase || dlSource
              ? {
                  download: {
                    ...prevDl,
                    ...(dlPhase ? { phase: dlPhase } : {}),
                    ...(typeof data?.fraction === "number"
                      ? { fraction: data.fraction }
                      : {}),
                    ...(familyId ? { familyId } : {}),
                    ...(dlSource ? { source: dlSource } : {}),
                  },
                }
              : {};
          const nextPatch = {
            operationInProgress: true,
            ...(phase ? { phase } : {}),
            ...(familyId ? { activeFamilyId: familyId } : {}),
            ...downloadPatch,
            ...(data?.error ? { phase: "error", lastError: { message: String(data.error) } } : {}),
          };
          lastStrataStatusPatch = {
            ...(lastStrataStatusPatch && typeof lastStrataStatusPatch === "object"
              ? lastStrataStatusPatch
              : {}),
            ...nextPatch,
            ...(nextPatch.download ? { download: nextPatch.download } : {}),
          };
          patchStrataStatusDom(lastStrataStatusPatch);
        }
      }
    }
  };
  sock.onerror = () => {
    setConnChrome(
      "bad",
      t("conn.unreachable"),
      url,
      t("conn.wsError"),
    );
  };
  sock.onclose = () => {
    setConnChrome(
      "connecting",
      t("conn.disconnected"),
      t("conn.retrying"),
      t("conn.disconnectedDetail"),
    );
    sock = null;
    const delay = wsReconnectDelayMs;
    wsReconnectDelayMs = Math.min(Math.round(wsReconnectDelayMs * 1.4), 15000);
    setTimeout(connect, delay);
  };
}

function startDesktopConnection() {
  if (isTauriShell()) {
    // Let the supervised Node child bind WS before the first attempt (Windows cold boot).
    setTimeout(connect, 2000);
    return;
  }
  connect();
}

function rpc(method, params = {}, opts = {}) {
  return new Promise((resolve, reject) => {
    if (!sock || sock.readyState !== WebSocket.OPEN) {
      reject(new Error("not connected"));
      return;
    }
    const id = rpcSeq++;
    const timeoutMs = typeof opts.timeoutMs === "number" ? opts.timeoutMs : 20_000;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`RPC timeout: ${method}`));
    }, timeoutMs);
    pending.set(id, {
      resolve: (msg) => {
        clearTimeout(timer);
        resolve(msg);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    sock.send(JSON.stringify({ id, method, params }));
  });
}

function currentProfileLabel() {
  const aid = accountId();
  if (!aid) return t("profile.noneSelected");
  const row = cachedAccounts.find((a) => a.accountId === aid);
  return row?.displayName || aid;
}

const LANGUAGE_ICON_SVG = `<svg class="locale-switcher__icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>`;

/** Lucide-style info — reopen setup guide / how to use the app. */
const SETUP_GUIDE_ICON_SVG = `<svg class="topbar-icon-btn__icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>`;

/** Lucide-style qr-code — shortcut into Connections → Pair devices. */
const PAIRING_QR_ICON_SVG = `<svg class="topbar-icon-btn__icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/><path d="M3 12h.01"/><path d="M12 3h.01"/><path d="M12 16v.01"/><path d="M16 12h1"/><path d="M21 12v.01"/><path d="M12 21v-1"/></svg>`;

const THEME_SUN_SVG = `<svg class="topbar-icon-btn__icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>`;
const THEME_MOON_SVG = `<svg class="topbar-icon-btn__icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`;

function currentLocaleLabel() {
  return LOCALE_OPTIONS.find((o) => o.id === getLocale())?.label || getLocale();
}

function closeTopbarMenus() {
  const profileBtn = document.getElementById("nav-profile-btn");
  const profileMenu = document.getElementById("nav-profile-menu");
  if (profileBtn && profileMenu) {
    profileMenu.hidden = true;
    profileBtn.setAttribute("aria-expanded", "false");
  }
  const localeBtn = document.getElementById("locale-switcher-btn");
  const localeMenu = document.getElementById("locale-switcher-menu");
  if (localeBtn && localeMenu) {
    localeMenu.hidden = true;
    localeBtn.setAttribute("aria-expanded", "false");
  }
  const themeBtn = document.getElementById("theme-switcher-btn");
  const themeMenu = document.getElementById("theme-switcher-menu");
  if (themeBtn && themeMenu) {
    themeMenu.hidden = true;
    themeBtn.setAttribute("aria-expanded", "false");
  }
}

function navProfileHtml() {
  const aid = accountId();
  const name = currentProfileLabel();
  const items = cachedAccounts
    .map(
      (a) =>
        `<button type="button" role="option" class="nav-profile-option${
          a.accountId === aid ? " selected" : ""
        }" data-account-id="${escapeHtml(a.accountId)}" aria-selected="${
          a.accountId === aid ? "true" : "false"
        }">${escapeHtml(a.displayName || a.accountId)}</button>`,
    )
    .join("");
  return `<div class="nav-profile topbar-chip">
    <button type="button" id="nav-profile-btn" class="nav-profile-btn" aria-haspopup="listbox" aria-expanded="false" title="${escapeHtml(
      t("profile.switchHint"),
    )}">
      <span class="nav-profile-meta">${escapeHtml(t("profile.bar"))}</span>
      <span class="nav-profile-name">${escapeHtml(name)}</span>
      <span class="nav-profile-chevron" aria-hidden="true"></span>
    </button>
    <div class="nav-profile-menu" id="nav-profile-menu" role="listbox" hidden>
      ${
        items ||
        `<p class="nav-profile-empty">${escapeHtml(t("profile.empty"))}</p>`
      }
      <button type="button" class="nav-profile-manage" data-view="accounts">${escapeHtml(
        t("profile.manage"),
      )}</button>
    </div>
  </div>`;
}

function pairingQrShortcutHtml() {
  const tip = t("app.pairingQrTip");
  return `<button type="button" id="topbar-pairing-qr" class="topbar-icon-btn" title="${escapeHtml(
    tip,
  )}" aria-label="${escapeHtml(tip)}">${PAIRING_QR_ICON_SVG}</button>`;
}

function setupGuideShortcutHtml() {
  const tip = t("app.setupGuideTip");
  return `<button type="button" id="topbar-setup-guide" class="topbar-icon-btn" title="${escapeHtml(
    tip,
  )}" aria-label="${escapeHtml(tip)}">${SETUP_GUIDE_ICON_SVG}</button>`;
}

function localeSwitcherHtml() {
  const label = currentLocaleLabel();
  const tip = t("app.languageTip", { language: label });
  const menuLabel = t("app.languageMenu", { language: label });
  const options = LOCALE_OPTIONS.map(
    (o) =>
      `<li role="presentation"><button type="button" role="option" class="locale-switcher__option${
        o.id === getLocale() ? " active" : ""
      }" data-locale="${escapeHtml(o.id)}" aria-selected="${o.id === getLocale() ? "true" : "false"}">${escapeHtml(
        o.label,
      )}</button></li>`,
  ).join("");
  return `<div class="locale-switcher">
    <button type="button" id="locale-switcher-btn" class="locale-switcher__trigger topbar-icon-btn" aria-haspopup="listbox" aria-expanded="false" title="${escapeHtml(
      tip,
    )}" aria-label="${escapeHtml(menuLabel)}">
      ${LANGUAGE_ICON_SVG}
    </button>
    <ul class="locale-switcher__menu" id="locale-switcher-menu" role="listbox" aria-label="${escapeHtml(
      t("app.languagePicker"),
    )}" hidden>${options}</ul>
  </div>`;
}

function themeSwitcherHtml() {
  const pref = getThemePreference();
  const tip = t("app.themeTip", { theme: t(`app.theme${pref[0].toUpperCase()}${pref.slice(1)}`) });
  const icon = resolvedTheme() === "light" ? THEME_SUN_SVG : THEME_MOON_SVG;
  const options = THEME_OPTIONS.map(
    (o) =>
      `<li role="presentation"><button type="button" role="option" class="locale-switcher__option${
        o.id === pref ? " active" : ""
      }" data-theme="${escapeHtml(o.id)}" aria-selected="${o.id === pref ? "true" : "false"}">${escapeHtml(
        t(o.labelKey),
      )}</button></li>`,
  ).join("");
  return `<div class="locale-switcher theme-switcher">
    <button type="button" id="theme-switcher-btn" class="locale-switcher__trigger topbar-icon-btn" aria-haspopup="listbox" aria-expanded="false" title="${escapeHtml(
      tip,
    )}" aria-label="${escapeHtml(t("app.themePicker"))}">
      ${icon}
    </button>
    <ul class="locale-switcher__menu" id="theme-switcher-menu" role="listbox" aria-label="${escapeHtml(
      t("app.themePicker"),
    )}" hidden>${options}</ul>
  </div>`;
}

function bindPairingQrShortcut() {
  const btn = document.getElementById("topbar-pairing-qr");
  if (!btn) return;
  btn.addEventListener("click", () => {
    closeTopbarMenus();
    void showView("pairing");
  });
}

function bindSetupGuideShortcut() {
  const btn = document.getElementById("topbar-setup-guide");
  if (!btn) return;
  btn.addEventListener("click", () => {
    closeTopbarMenus();
    void openSetupGuide({ firstLaunch: false });
  });
}

function bindNavProfile() {
  const btn = document.getElementById("nav-profile-btn");
  const menu = document.getElementById("nav-profile-menu");
  if (!btn || !menu) return;

  const close = () => {
    menu.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    document.removeEventListener("click", onDocClick);
  };
  const onDocClick = (ev) => {
    if (!menu.contains(ev.target) && ev.target !== btn && !btn.contains(ev.target)) {
      close();
    }
  };
  const open = () => {
    closeTopbarMenus();
    menu.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    setTimeout(() => document.addEventListener("click", onDocClick), 0);
  };

  btn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    if (menu.hidden) open();
    else close();
  });
  menu.querySelectorAll("[data-account-id]").forEach((opt) => {
    opt.addEventListener("click", () => {
      const next = opt.getAttribute("data-account-id") || "";
      if (next && next !== accountId()) {
        setAccountId(next);
        showToast(t("profile.using", { name: currentProfileLabel() }), "ok");
        void showView(activeView);
        return;
      }
      close();
    });
  });
  menu.querySelector("[data-view='accounts']")?.addEventListener("click", () => {
    close();
    void showView("accounts");
  });
}

function bindMenuSwitcher(rootSelector, btnId, menuId, optionAttr, onPick) {
  const root = document.querySelector(rootSelector);
  const btn = document.getElementById(btnId);
  const menu = document.getElementById(menuId);
  if (!root || !btn || !menu) return;

  const close = () => {
    menu.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    document.removeEventListener("mousedown", onPointerDown);
    document.removeEventListener("keydown", onKeyDown);
  };
  const onPointerDown = (ev) => {
    if (!root.contains(ev.target)) close();
  };
  const onKeyDown = (ev) => {
    if (ev.key === "Escape") close();
  };
  const open = () => {
    closeTopbarMenus();
    menu.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    setTimeout(() => {
      document.addEventListener("mousedown", onPointerDown);
      document.addEventListener("keydown", onKeyDown);
    }, 0);
  };

  btn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    if (menu.hidden) open();
    else close();
  });
  menu.querySelectorAll(`[${optionAttr}]`).forEach((opt) => {
    opt.addEventListener("click", () => {
      onPick(opt.getAttribute(optionAttr) || "");
      close();
    });
  });
}

function bindLocaleSwitcher() {
  bindMenuSwitcher(".locale-switcher:not(.theme-switcher)", "locale-switcher-btn", "locale-switcher-menu", "data-locale", (next) => {
    if (next && next !== getLocale()) setLocale(next);
  });
}

function bindThemeSwitcher() {
  bindMenuSwitcher(".theme-switcher", "theme-switcher-btn", "theme-switcher-menu", "data-theme", (next) => {
    if (next && next !== getThemePreference()) setThemePreference(next);
  });
}

function renderTopbarTools() {
  const tools = document.getElementById("topbar-tools");
  if (!tools) return;
  // Profile · pairing QR · theme · language · setup guide (info).
  tools.innerHTML = `${navProfileHtml()}${pairingQrShortcutHtml()}${themeSwitcherHtml()}${localeSwitcherHtml()}${setupGuideShortcutHtml()}`;
  bindNavProfile();
  bindPairingQrShortcut();
  bindThemeSwitcher();
  bindLocaleSwitcher();
  bindSetupGuideShortcut();
}

function renderNav(active) {
  const nav = document.getElementById("nav");
  const items = VIEWS.filter((v) => v.id !== "homeChat" || haHomeChatReady)
    .map((v) => {
      const on = v.id === active;
      return `<button type="button" data-view="${v.id}" class="nav-item${on ? " active" : ""}" aria-current="${
        on ? "page" : "false"
      }">${navItemIcon(v.id)}<span class="nav-item-label">${escapeHtml(t(v.labelKey))}</span></button>`;
    })
    .join("");
  nav.innerHTML = `<div class="nav-brand">
      <img src="/logo.png" width="32" height="32" alt="" />
      <div class="nav-brand-copy">
        <span class="nav-brand-name">${escapeHtml(t("app.name"))}</span>
        <span class="nav-brand-tag">${escapeHtml(t("app.lede"))}</span>
      </div>
    </div>
    <div class="nav-menu" role="navigation" aria-label="${escapeHtml(t("app.settings"))}">
      ${items}
    </div>`;
  nav.querySelectorAll("button[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => showView(btn.dataset.view));
  });
  renderTopbarTools();
}

function pickDefaultProfile(accounts) {
  if (!accounts.length) return "";
  const stored = accountId();
  if (stored && accounts.some((a) => a.accountId === stored)) return stored;
  // Fall back to most recently created when last-used is missing/stale.
  const sorted = [...accounts].sort((a, b) =>
    String(b.createdAt || "").localeCompare(String(a.createdAt || "")),
  );
  return sorted[0]?.accountId || accounts[0].accountId;
}

async function listAccountRows() {
  const res = await rpc("home.listAccounts");
  if (res.error) throw new Error(res.error.message || "listAccounts failed");
  const accounts = res.result?.accounts || [];
  const next = pickDefaultProfile(accounts);
  if (next) setAccountId(next);
  cachedAccounts = accounts;
  return accounts;
}

let profileGateBound = false;

function hideProfileGate() {
  const gate = document.getElementById("profile-gate");
  if (gate) gate.hidden = true;
  document.body.classList.remove("modal-open");
}

function bindProfileGateForm() {
  if (profileGateBound) return;
  profileGateBound = true;
  document.getElementById("profile-gate-form")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    const displayName = String(fd.get("displayName") || "").trim();
    if (!displayName) return;
    const btn = ev.target.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      const ans = await rpc("home.createAccount", { displayName });
      if (ans.error) {
        showToast(errMsg(ans) || t("profile.createFailed"), "err");
        return;
      }
      const created = ans.result?.account;
      if (created?.accountId) {
        setAccountId(created.accountId);
        showToast(t("profile.welcomeToast", { name: created.displayName || displayName }));
      }
      hideProfileGate();
      applyDomI18n();
      await showView(activeView);
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

/** Blocking modal when the household has no profiles yet. */
async function ensureProfileGate() {
  if (!sock || sock.readyState !== WebSocket.OPEN) return false;
  bindProfileGateForm();
  const accounts = await listAccountRows();
  const gate = document.getElementById("profile-gate");
  if (!gate) return accounts.length > 0;
  if (accounts.length === 0) {
    gate.hidden = false;
    document.body.classList.add("modal-open");
    gate.querySelector('input[name="displayName"]')?.focus();
    return false;
  }
  hideProfileGate();
  return true;
}

/** First-launch LLM checklist + re-openable from System → This machine. */
const SETUP_GUIDE_DONE_KEY = "envoyhome.onboarding.guide_completed";
const SETUP_GUIDE_INTRO_KEY = "envoyhome.onboarding.introduced";

function isSetupGuideCompleted() {
  return localStorage.getItem(SETUP_GUIDE_DONE_KEY) === "1";
}

function markSetupGuideCompleted() {
  localStorage.setItem(SETUP_GUIDE_DONE_KEY, "1");
  localStorage.setItem(SETUP_GUIDE_INTRO_KEY, "1");
}

/** True when at least one cloud/local provider can run turns. */
async function hasLlmConfigured(aid) {
  try {
    const body = await listProvidersRpc(aid || "");
    const providers = Array.isArray(body.result?.providers) ? body.result.providers : [];
    if (providers.some((p) => p && p.enabled !== false)) return true;
  } catch {
    /* ignore */
  }
  try {
    const st = await rpc(
      "home.getLocalEngineStatus",
      aid ? { accountId: aid } : {},
    );
    const mode = st.result?.mode;
    return st.result?.enabled === true && mode && mode !== "off";
  } catch {
    return false;
  }
}

/**
 * One-shot: upgrades that already have an LLM skip the new first-run checklist.
 * Fresh installs (no providers yet) still see it after the profile gate.
 */
async function migrateSetupGuideIfNeeded(aid) {
  if (localStorage.getItem(SETUP_GUIDE_INTRO_KEY)) return;
  if (localStorage.getItem(SETUP_GUIDE_DONE_KEY)) {
    localStorage.setItem(SETUP_GUIDE_INTRO_KEY, "1");
    return;
  }
  if (await hasLlmConfigured(aid)) {
    localStorage.setItem(SETUP_GUIDE_DONE_KEY, "1");
  }
  localStorage.setItem(SETUP_GUIDE_INTRO_KEY, "1");
}

function hideSetupGuide() {
  const guide = document.getElementById("setup-guide");
  if (guide) guide.hidden = true;
  const otherOpen = [...document.querySelectorAll(".modal-backdrop")].some(
    (el) => !el.hidden,
  );
  if (!otherOpen) document.body.classList.remove("modal-open");
}

/**
 * Desktop setup checklist (LLM cloud or Local Model; optional phone pair).
 * @param {{ firstLaunch?: boolean }} [opts]
 */
async function openSetupGuide(opts = {}) {
  const firstLaunch = opts.firstLaunch === true;
  const guide = document.getElementById("setup-guide");
  const body = document.getElementById("setup-guide-body");
  if (!guide || !body) return;

  const step = (n, title, lede, cta, go, primary = false) =>
    `<div class="setup-guide-step">
      <div class="setup-guide-step-num" aria-hidden="true">${n}</div>
      <div class="setup-guide-step-body">
        <strong>${escapeHtml(title)}</strong>
        <p class="muted">${escapeHtml(lede)}</p>
        <button type="button" class="setup-guide-cta${
          primary ? " setup-guide-cta--primary" : ""
        }" data-setup-go="${escapeHtml(go)}">${escapeHtml(cta)}</button>
      </div>
    </div>`;

  body.innerHTML = `
    <img class="profile-gate-mark" src="/logo.png" width="48" height="48" alt="" />
    <h2 id="setup-guide-title">${escapeHtml(t("setupGuide.title"))}</h2>
    <p class="muted profile-gate-lede">${escapeHtml(
      firstLaunch ? t("setupGuide.introFirst") : t("setupGuide.intro"),
    )}</p>
    <div class="setup-guide-steps">
      ${step(
        1,
        t("setupGuide.stepCloudTitle"),
        t("setupGuide.stepCloudBody"),
        t("setupGuide.stepCloudCta"),
        "models",
        true,
      )}
      ${step(
        2,
        t("setupGuide.stepLocalTitle"),
        t("setupGuide.stepLocalBody"),
        t("setupGuide.stepLocalCta"),
        "local",
      )}
      ${step(
        3,
        t("setupGuide.stepPhoneTitle"),
        t("setupGuide.stepPhoneBody"),
        t("setupGuide.stepPhoneCta"),
        "pairing",
      )}
      ${step(
        4,
        t("setupGuide.stepLoTitle"),
        t("setupGuide.stepLoBody"),
        t("setupGuide.stepLoCta"),
        "system",
      )}
    </div>
    <p class="muted setup-guide-note">${escapeHtml(t("setupGuide.note"))}</p>
    <div class="setup-guide-actions">
      <button type="button" class="setup-guide-dismiss" data-setup-dismiss="1">${escapeHtml(
        firstLaunch ? t("setupGuide.skipCta") : t("setupGuide.doneCta"),
      )}</button>
    </div>`;

  const finish = async (nextView) => {
    if (firstLaunch) markSetupGuideCompleted();
    hideSetupGuide();
    if (nextView) await showView(nextView);
  };

  body.querySelectorAll("[data-setup-go]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const go = btn.getAttribute("data-setup-go");
      if (go === "system") systemTab = "files";
      void finish(go || null);
    });
  });
  body.querySelector("[data-setup-dismiss]")?.addEventListener("click", () => {
    void finish(null);
  });

  guide.hidden = false;
  document.body.classList.add("modal-open");
}

/** After profile exists: show checklist once until completed or skipped. */
async function maybeShowFirstLaunchSetupGuide(aid) {
  await migrateSetupGuideIfNeeded(aid);
  if (isSetupGuideCompleted()) return;
  const guide = document.getElementById("setup-guide");
  if (guide && !guide.hidden) return;
  await openSetupGuide({ firstLaunch: true });
}

function pre(obj) {
  return `<pre>${JSON.stringify(obj, null, 2)}</pre>`;
}

function errMsg(res) {
  if (res?.error) return res.error.message || JSON.stringify(res.error);
  return null;
}

/** Tauri IPC when running inside the desktop shell (`withGlobalTauri`). */
function tauriInvoke(cmd, args) {
  const invoke = globalThis.__TAURI__?.core?.invoke;
  if (typeof invoke !== "function") return Promise.resolve(undefined);
  return invoke(cmd, args);
}

function isTauriShell() {
  return typeof globalThis.__TAURI__?.core?.invoke === "function";
}

/** Open http(s) in the system browser (Tauri) or a new tab (plain browser).
 *  Resolves `false` when the open clearly failed. */
function openExternalUrl(url) {
  const href = String(url || "").trim();
  if (!/^https?:\/\//i.test(href)) return Promise.resolve(false);
  if (isTauriShell()) {
    return tauriInvoke("open_external_url", { url: href })
      .then(() => true)
      .catch((err) => {
        console.warn("open_external_url failed", err);
        return false;
      });
  }
  window.open(href, "_blank", "noopener,noreferrer");
  return Promise.resolve(true);
}

const APP_RELEASES_URL = "https://github.com/allenpeng0705/EnvoyHome/releases";

function showAppUpdateToast(message, label, onAction, kind = "ok") {
  const el = document.getElementById("toast");
  if (!el) return;
  el.hidden = false;
  el.className = `toast ${kind} toast-with-action`;
  el.replaceChildren();
  const text = document.createElement("span");
  text.className = "toast-text";
  text.textContent = message;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "toast-action";
  btn.textContent = label;
  btn.addEventListener("click", () => {
    el.hidden = true;
    onAction();
  });
  el.append(text, btn);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, kind === "err" ? 20000 : 12000);
}

let appUpdateInstalling = false;

function showAppUpdateProgress(message) {
  showToast(message, "ok");
  clearTimeout(toastTimer);
  const status = document.getElementById("app-update-status");
  if (status) status.textContent = message;
}

async function confirmAndInstallAppUpdate(current, latest, releasesUrl) {
  if (appUpdateInstalling) return;
  const install = await confirmDialog({
    title: t("appUpdate.availableTitle"),
    body: t("appUpdate.installBody", { current, latest }),
    okLabel: t("appUpdate.install"),
    cancelLabel: t("appUpdate.notNow"),
  });
  if (!install || appUpdateInstalling) return;
  appUpdateInstalling = true;
  document.getElementById("app-update-check")?.toggleAttribute("disabled", true);
  const result = await installAppUpdate({
    bridge: globalThis.__TAURI__,
    t,
    show: showAppUpdateProgress,
    version: latest,
  });
  if (result.ok) return;
  appUpdateInstalling = false;
  document.getElementById("app-update-check")?.toggleAttribute("disabled", false);
  const status = document.getElementById("app-update-status");
  if (status) status.textContent = result.message;
  showAppUpdateToast(result.message, t("appUpdate.openReleases"), () => void openExternalUrl(releasesUrl), "err");
}

/** Compare installed desktop app vs GitHub latest release; guide user to the download page.
 *  @param {{ mode?: 'manual' | 'auto' }} [opts] — `auto` runs silently on launch (toast only if newer). */
async function runAppUpdateCheck(opts = {}) {
  const auto = opts.mode === "auto";
  if (appUpdateInstalling) return;
  if (!isTauriShell()) {
    if (!auto) {
      void openExternalUrl(APP_RELEASES_URL);
      showToast(t("appUpdate.browserHint"), "ok");
    }
    return;
  }
  if (!auto) showToast(t("appUpdate.checking"), "ok");
  let r;
  try {
    r = await tauriInvoke("check_app_update");
  } catch (err) {
    console.warn("check_app_update failed", err);
    r = null;
  }
  if (appUpdateInstalling) return;
  if (!r || typeof r !== "object") {
    if (!auto) {
      showToast(t("appUpdate.checkFailed"), "err");
      void openExternalUrl(APP_RELEASES_URL);
    }
    return;
  }
  const releasesUrl = String(r.releasesUrl || APP_RELEASES_URL);
  if (r.checkError) {
    if (r.checkError === "disabled" || auto) return;
    showToast(t("appUpdate.checkFailed"), "err");
    void openExternalUrl(releasesUrl);
    return;
  }
  if (r.updateAvailable && r.latest) {
    const current = String(r.current || "—");
    const latest = String(r.latest);
    if (r.canInstall === true) {
      const install = () => void confirmAndInstallAppUpdate(current, latest, releasesUrl);
      if (auto) showAppUpdateToast(t("appUpdate.availableToast", { current, latest }), t("appUpdate.install"), install);
      else install();
      return;
    }
    if (auto) {
      showAppUpdateToast(
        t("appUpdate.availableToast", { current, latest }),
        t("appUpdate.openReleases"),
        () => void openExternalUrl(releasesUrl),
      );
      return;
    }
    const open = await confirmDialog({
      title: t("appUpdate.availableTitle"),
      body: t("appUpdate.availableBody", { current, latest }),
      okLabel: t("appUpdate.openReleases"),
      cancelLabel: t("appUpdate.notNow"),
    });
    if (open) void openExternalUrl(releasesUrl);
    return;
  }
  if (!auto) {
    showToast(
      t("appUpdate.upToDate", { version: String(r.current || r.latest || "—") }),
      "ok",
    );
  }
}

let appUpdateAutoCheckStarted = false;

/** Once per desktop launch: check GitHub after the shell has settled (non-blocking). */
function scheduleAutoAppUpdateCheck() {
  if (!isTauriShell() || appUpdateAutoCheckStarted) return;
  appUpdateAutoCheckStarted = true;
  window.setTimeout(() => {
    void runAppUpdateCheck({ mode: "auto" });
  }, 5000);
}

/** Tauri webviews ignore target=_blank — route external anchors via open_external_url. */
document.addEventListener(
  "click",
  (ev) => {
    if (ev.defaultPrevented) return;
    if (ev.button !== 0) return;
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    const a = ev.target instanceof Element ? ev.target.closest("a[href]") : null;
    if (!a) return;
    const href = a.getAttribute("href") || "";
    if (!/^https?:\/\//i.test(href)) return;
    if (!isTauriShell()) return;
    ev.preventDefault();
    void openExternalUrl(href);
  },
  true,
);

/** Best-effort absolute path from a dropped File (Tauri / WKWebView). */
function pathFromDroppedFile(file) {
  if (!file) return "";
  const p = /** @type {{ path?: string }} */ (file).path;
  return typeof p === "string" && p.trim() ? p.trim() : "";
}

/** Context window presets (wire = absolute tokens). Includes common vendor windows. */
const CONTEXT_TOKEN_PRESETS = [
  { value: 128_000, labelKey: "models.context128k" },
  { value: 200_000, labelKey: "models.context200k" },
  { value: 204_800, labelKey: "models.context205k" },
  { value: 256_000, labelKey: "models.context256k" },
  { value: 400_000, labelKey: "models.context400k" },
  { value: 500_000, labelKey: "models.context500k" },
  { value: 512_000, labelKey: "models.context512k" },
  { value: 1_000_000, labelKey: "models.context1m" },
  { value: 1_050_000, labelKey: "models.context1m05" },
  { value: 2_000_000, labelKey: "models.context2m" },
  { value: 10_000_000, labelKey: "models.context10m" },
];

function contextTokensSelectValue(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return "";
  const exact = CONTEXT_TOKEN_PRESETS.find((p) => p.value === n);
  if (exact) return String(exact.value);
  // Nearest preset (legacy raw token counts).
  let best = CONTEXT_TOKEN_PRESETS[0];
  let bestDist = Math.abs(n - best.value);
  for (const p of CONTEXT_TOKEN_PRESETS) {
    const d = Math.abs(n - p.value);
    if (d < bestDist) {
      best = p;
      bestDist = d;
    }
  }
  return String(best.value);
}

/** Optional Smart Routing fields — Advanced on add + editable on cards (collapsed). */
function providerRoutingFieldsHtml(values = {}) {
  const v = (key, fallback = "") => {
    const x = values[key];
    return x == null || x === "" ? fallback : String(x);
  };
  const ctxSel = contextTokensSelectValue(values.contextTokens);
  const ctxOpts = CONTEXT_TOKEN_PRESETS.map(
    (p) =>
      `<option value="${p.value}" ${ctxSel === String(p.value) ? "selected" : ""}>${escapeHtml(
        t(p.labelKey),
      )}</option>`,
  ).join("");
  const costSel = costRankSelectValue(values.costRank);
  const costOpts = COST_TIERS.map(
    (tier) =>
      `<option value="${tier.costRank}" ${costSel === String(tier.costRank) ? "selected" : ""}>${escapeHtml(
        t(tier.labelKey),
      )}</option>`,
  ).join("");
  const lat = String(values.latencyClass || "");
  const latOpts = [
    ["", "models.latencyUnset"],
    ["fast", "models.latencyFast"],
    ["standard", "models.latencyStandard"],
    ["slow", "models.latencySlow"],
  ]
    .map(
      ([val, key]) =>
        `<option value="${escapeHtml(val)}" ${lat === val ? "selected" : ""}>${escapeHtml(t(key))}</option>`,
    )
    .join("");
  return `<details class="prov-advanced">
            <summary>${escapeHtml(t("models.advanced"))}</summary>
            <p class="muted routing-hint">${escapeHtml(t("models.advancedHint"))}</p>
            <label>${escapeHtml(t("models.paramCountB"))}
              <input name="paramCountB" type="number" step="0.1" min="0" placeholder="e.g. 8" value="${escapeHtml(v("paramCountB"))}" />
            </label>
            <label>${escapeHtml(t("models.costRank"))}
              <select name="costRank">
                <option value="" ${costSel === "" ? "selected" : ""}>${escapeHtml(t("models.costUnset"))}</option>
                ${costOpts}
              </select>
            </label>
            <p class="muted routing-hint">${escapeHtml(t("models.costRankHint"))}</p>
            <label>${escapeHtml(t("models.contextTokens"))}
              <select name="contextTokens">
                <option value="" ${ctxSel === "" ? "selected" : ""}>${escapeHtml(t("models.contextUnset"))}</option>
                ${ctxOpts}
              </select>
            </label>
            <label>${escapeHtml(t("models.latencyClass"))}
              <select name="latencyClass">${latOpts}</select>
            </label>
            <label class="prov-check">
              <input type="checkbox" name="supportsVision" ${values.supportsVision === true ? "checked" : ""} />
              <span>${escapeHtml(t("models.supportsVision"))}</span>
            </label>
          </details>`;
}

/**
 * Parse Advanced fields. Tools are always assumed supported.
 * Empty / Unset → null so the daemon clears the stored value (autosave must not keep stale ranks).
 */
function routingPropsFromFormData(fd) {
  const out = { supportsTools: true };
  const rawParams = String(fd.get("paramCountB") ?? "").trim();
  if (rawParams === "") out.paramCountB = null;
  else {
    const paramCountB = Number(rawParams);
    if (Number.isFinite(paramCountB) && paramCountB > 0) out.paramCountB = paramCountB;
  }
  const rawCost = String(fd.get("costRank") ?? "").trim();
  if (rawCost === "") out.costRank = null;
  else {
    const costRank = Number(rawCost);
    if (Number.isFinite(costRank)) out.costRank = costRank;
  }
  const rawCtx = String(fd.get("contextTokens") ?? "").trim();
  if (rawCtx === "") out.contextTokens = null;
  else {
    const contextTokens = Number(rawCtx);
    if (Number.isFinite(contextTokens) && contextTokens > 0) {
      out.contextTokens = Math.floor(contextTokens);
    }
  }
  const rawLat = String(fd.get("latencyClass") ?? "").trim();
  if (rawLat === "") out.latencyClass = null;
  else if (rawLat === "fast" || rawLat === "standard" || rawLat === "slow") {
    out.latencyClass = rawLat;
  }
  out.supportsVision = fd.get("supportsVision") === "on";
  return out;
}

/** One-line Advanced summary under a provider card. */
function providerRoutingSummaryText(p) {
  const ctxLabel = (() => {
    if (p.contextTokens == null) return null;
    const sel = contextTokensSelectValue(p.contextTokens);
    const preset = CONTEXT_TOKEN_PRESETS.find((x) => String(x.value) === sel);
    return preset ? t(preset.labelKey) : `${p.contextTokens}`;
  })();
  const latLabel =
    p.latencyClass === "fast"
      ? t("models.latencyFast")
      : p.latencyClass === "standard"
        ? t("models.latencyStandard")
        : p.latencyClass === "slow"
          ? t("models.latencySlow")
          : null;
  return [
    p.paramCountB != null ? `${p.paramCountB}B` : null,
    (() => {
      const tier = costTierForRank(p.costRank);
      return tier ? t(tier.labelKey) : null;
    })(),
    ctxLabel,
    latLabel,
    p.supportsVision === true ? t("models.supportsVision") : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Fill Advanced inputs under `root` from a curated model profile (preset catalog).
 * Curated picks seed vision from the catalog so V-LLM-12 soft-fallback can see
 * `supportsVision: true` without a second card edit; Other/blank clears it.
 * @param {ParentNode|null|undefined} root
 * @param {object} [profile]
 * @param {{ applyVision?: boolean }} [opts] — default true; pass false only to leave the checkbox alone.
 */
function fillRoutingFieldsFromProfile(root, profile, opts = {}) {
  if (!root) return;
  const setInput = (name, value) => {
    const el = root.querySelector(`[name="${name}"]`);
    if (!el) return;
    if (el.type === "checkbox") {
      el.checked = value === true;
      return;
    }
    if (value == null || value === "") {
      el.value = "";
      return;
    }
    if (name === "contextTokens") {
      el.value = contextTokensSelectValue(value);
      return;
    }
    if (name === "costRank") {
      el.value = costRankSelectValue(value);
      return;
    }
    el.value = String(value);
  };
  setInput("paramCountB", profile?.paramCountB);
  setInput("costRank", profile?.costRank);
  setInput("contextTokens", profile?.contextTokens);
  setInput("latencyClass", profile?.latencyClass);
  if (opts.applyVision !== false) {
    setInput("supportsVision", profile?.supportsVision === true);
  }
}

/** Match a saved provider to a curated preset (id → baseUrl) for the model picker. */
function matchPresetForProvider(p) {
  const presets = listProviderPresets({ includeLocal: true });
  if (!p || typeof p !== "object") return null;
  const byId = presets.find(
    (x) => x.defaultProviderId === p.id || x.id === p.id,
  );
  if (byId && listPresetModels(byId).length > 0) return byId;
  const base = String(p.baseUrl || "")
    .replace(/\/+$/, "")
    .toLowerCase();
  if (!base) return null;
  const byUrl = presets.find((x) => {
    const pb = String(x.baseUrl || "")
      .replace(/\/+$/, "")
      .toLowerCase();
    return pb && pb === base;
  });
  if (byUrl && listPresetModels(byUrl).length > 0) return byUrl;
  return null;
}

/** On-card model picker (curated select + Other), or free-text when no catalog match. */
function providerCardModelHtml(p) {
  const preset = matchPresetForProvider(p);
  const models = preset ? listPresetModels(preset) : [];
  const cur = String(p.model || "");
  if (!models.length) {
    return `<label class="prov-model-field">${escapeHtml(t("models.model"))}
      <input type="text" name="model" class="prov-card-model-custom" value="${escapeHtml(cur)}" placeholder="${escapeHtml(t("models.modelHint"))}" autocomplete="off" />
    </label>
    <p class="muted routing-hint">${escapeHtml(t("models.cardModelHint"))}</p>`;
  }
  const inList = models.some((m) => m.id === cur);
  const opts =
    models
      .map((m) => {
        const shown = m.label || m.id;
        const sel = inList && m.id === cur ? " selected" : "";
        return `<option value="${escapeHtml(m.id)}"${sel}>${escapeHtml(shown)}</option>`;
      })
      .join("") +
    `<option value="__custom__"${inList ? "" : " selected"}>${escapeHtml(t("models.modelOther"))}</option>`;
  return `<label class="prov-model-field">${escapeHtml(t("models.model"))}
      <select name="modelPick" class="prov-card-model-pick">${opts}</select>
    </label>
    <label class="prov-model-custom-field"${inList ? " hidden" : ""}>${escapeHtml(t("models.modelCustom"))}
      <input type="text" name="model" class="prov-card-model-custom" value="${escapeHtml(cur)}" placeholder="${escapeHtml(t("models.modelHint"))}" autocomplete="off" />
    </label>
    <p class="muted routing-hint">${escapeHtml(t("models.cardModelHint"))}</p>`;
}

/** Prefer account-scoped routing; fall back if an older daemon still uses emptyParams. */
async function listProvidersRpc(aid) {
  if (!aid) return rpc("home.listProviders", {});
  const withAid = await rpc("home.listProviders", { accountId: aid });
  if (!withAid.error) return withAid;
  const msg = errMsg(withAid) || "";
  if (/accountId.*not an allowed field|\/params\/accountId/i.test(msg)) {
    return rpc("home.listProviders", {});
  }
  return withAid;
}

async function ensureChatSession(aid, purpose = "general") {
  const dedicated = dedicatedChat(purpose);
  let sid = readChatSessionId(purpose);
  if (!sid) sid = loadStoredChatSessionId(aid, purpose);
  if (sid) {
    // Reuse stored session if the daemon still has it (keeps multi-turn history).
    // Dedicated chats: always reuse the single session — never mint a second while one exists.
    const probe = await rpc("home.getTranscript", { accountId: aid, sessionId: sid }).catch(
      () => null,
    );
    if (probe && !probe.error) {
      writeChatSessionId(purpose, sid);
      storeChatSessionId(aid, purpose, sid);
      return sid;
    }
  }
  // Dedicated: if pointer stale, prefer an existing session of that purpose.
  if (dedicated) {
    const listed = await rpc("home.listSessions", { accountId: aid }).catch(() => null);
    const row = (listed?.result?.sessions || []).find((s) => s.purpose === purpose);
    if (row?.sessionId) {
      writeChatSessionId(purpose, row.sessionId);
      storeChatSessionId(aid, purpose, row.sessionId);
      return row.sessionId;
    }
  }
  const pendingTitle = !dedicated ? String(pendingNewChatTitle || "").trim() : "";
  const dedicatedTitle =
    purpose === "home"
      ? t("homeChat.sessionTitle")
      : purpose === "schedules"
        ? t("schedulesChat.sessionTitle")
        : "";
  const opened = await rpc("home.openSession", {
    accountId: aid,
    // General: optional New-chat name; else daemon auto-titles from first message.
    ...(dedicated
      ? { title: dedicatedTitle, purpose }
      : {
          purpose: "general",
          ...(pendingTitle ? { title: pendingTitle } : {}),
        }),
  });
  if (opened.error) throw new Error(errMsg(opened));
  sid = opened.result.sessionId;
  writeChatSessionId(purpose, sid);
  if (!dedicated) pendingNewChatTitle = "";
  storeChatSessionId(aid, purpose, sid);
  return sid;
}

/**
 * New-chat name dialog.
 * Returns null if cancelled (stay on current chat).
 * Empty string = start untitled (auto-title from first message later).
 * Non-empty = named chat (titleSource=user on open).
 */
function promptOptionalNewChatTitle() {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop wf-prompt-backdrop";
    backdrop.setAttribute("role", "presentation");
    let closed = false;
    backdrop.innerHTML = `
      <div class="modal-card wf-prompt-card chat-new-dialog" role="dialog" aria-modal="true" aria-labelledby="chat-new-title">
        <h2 id="chat-new-title">${escapeHtml(t("chat.new"))}</h2>
        <p class="muted chat-new-hint">${escapeHtml(t("chat.newNameHint"))}</p>
        <label class="wf-prompt-field">${escapeHtml(t("chat.newNamePrompt"))}
          <input id="chat-new-name" name="title" type="text" maxlength="120" value="" placeholder="${escapeHtml(t("chat.newNamePlaceholder"))}" />
        </label>
        <p class="muted wf-prompt-status le-error" data-chat-new-status hidden></p>
        <div class="row wf-prompt-actions chat-new-actions">
          <button type="button" class="secondary" data-chat-new-cancel>${escapeHtml(t("workflows.cancel"))}</button>
          <button type="button" class="secondary" data-chat-new-skip>${escapeHtml(t("chat.newSkip"))}</button>
          <button type="button" data-chat-new-create>${escapeHtml(t("chat.newCreate"))}</button>
        </div>
      </div>`;
    const input = /** @type {HTMLInputElement | null} */ (backdrop.querySelector("#chat-new-name"));
    const statusEl = /** @type {HTMLElement | null} */ (backdrop.querySelector("[data-chat-new-status]"));
    const finish = (value) => {
      if (closed) return;
      closed = true;
      document.removeEventListener("keydown", onKeydown, true);
      backdrop.remove();
      resolve(value);
    };
    const readTitle = () => String(input?.value || "").trim().slice(0, 120);
    const showNeedName = () => {
      if (!statusEl) return;
      statusEl.hidden = false;
      statusEl.textContent = t("chat.newNeedName");
      input?.focus();
    };
    const onKeydown = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        finish(null);
        return;
      }
      if (ev.key !== "Enter") return;
      ev.preventDefault();
      const title = readTitle();
      // Enter with a name → Create; empty → Start without name.
      finish(title || "");
    };
    backdrop.querySelector("[data-chat-new-cancel]")?.addEventListener("click", () => finish(null));
    backdrop.querySelector("[data-chat-new-skip]")?.addEventListener("click", () => finish(""));
    backdrop.querySelector("[data-chat-new-create]")?.addEventListener("click", () => {
      const title = readTitle();
      if (!title) {
        showNeedName();
        return;
      }
      finish(title);
    });
    backdrop.addEventListener("click", (ev) => {
      if (ev.target === backdrop) finish(null);
    });
    document.addEventListener("keydown", onKeydown, true);
    document.body.appendChild(backdrop);
    input?.focus();
  });
}

/**
 * General Chat — ChatGPT-style New chat: clear the composer/thread locally.
 * A session id is minted only on the first send (`ensureChatSession`), so the
 * list never fills with empty shells the user never messaged.
 * Optional name is stored in `pendingNewChatTitle` until openSession.
 */
async function startNewGeneralChat(aid, opts = {}) {
  if (chatSessionBusy(chatSessionId)) throw new Error(t("chat.busyTurn"));
  const askName = opts.askName !== false;
  let title = "";
  if (askName) {
    const chosen = await promptOptionalNewChatTitle();
    if (chosen === null) return null;
    title = chosen;
  }
  await pruneEmptyGeneralSessions(aid).catch(() => undefined);
  chatSessionId = "";
  pendingNewChatTitle = title;
  try {
    localStorage.removeItem(chatSessionStorageKey(aid, "general"));
  } catch {
    /* ignore */
  }
  chatLog.length = 0;
  return title;
}

/** Drop empty general sessions left behind by older New-chat / ensure paths. */
async function pruneEmptyGeneralSessions(aid) {
  const listed = await rpc("home.listSessions", { accountId: aid });
  if (listed.error) return;
  const rows = listed.result?.sessions || [];
  for (const s of rows) {
    if ((s.purpose || "general") !== "general") continue;
    if (Number(s.messageCount || 0) > 0) continue;
    if (s.sessionId === chatSessionId) continue;
    // Keep schedule/system shells out of the way by deleting empties only.
    await rpc("home.removeSession", { accountId: aid, sessionId: s.sessionId }).catch(() => null);
  }
}

/** Resolve display title for the open general session (from list or fallback). */
async function currentGeneralChatTitle(aid) {
  if (!aid) return t("chat.untitled");
  if (!chatSessionId) {
    const pending = String(pendingNewChatTitle || "").trim();
    return pending || t("chat.new");
  }
  try {
    const rows = await listGeneralChatSessions(aid);
    const hit = rows.find((s) => s.sessionId === chatSessionId);
    if (hit?.title) return String(hit.title);
  } catch {
    /* fall through */
  }
  return t("chat.untitled");
}

async function selectGeneralChatSession(aid, sessionId) {
  if (chatSessionBusy(chatSessionId)) throw new Error(t("chat.busyTurn"));
  chatSessionId = sessionId;
  pendingNewChatTitle = "";
  storeChatSessionId(aid, "general", sessionId);
  chatLog.length = 0;
  await hydrateChatLogFromTranscript(aid, sessionId, chatLog);
}

/** True when a listSessions row belongs in the Chats rail (user-messaged, not system). */
function isUserFacingGeneralChat(s) {
  if ((s?.purpose || "general") !== "general") return false;
  if (Number(s?.messageCount || 0) <= 0) return false;
  // Channel/hatch inbound + schedule/workflow shells are daemon-created, not Recents.
  if (s?.channel) return false;
  const title = String(s?.title || "").trim();
  if (!title) return true;
  if (/^schedule:/i.test(title)) return false;
  if (/^workflow-test:/i.test(title)) return false;
  if (/^hatch$/i.test(title)) return false;
  if (/\binbound$/i.test(title)) return false;
  return true;
}

async function listGeneralChatSessions(aid) {
  const listed = await rpc("home.listSessions", { accountId: aid });
  if (listed.error) throw new Error(errMsg(listed));
  return (listed.result?.sessions || []).filter(isUserFacingGeneralChat).slice(0, 40);
}

async function listArchivedGeneralChatSessions(aid) {
  const listed = await rpc("home.listSessions", {
    accountId: aid,
    includeArchived: true,
  });
  if (listed.error) throw new Error(errMsg(listed));
  return (listed.result?.sessions || [])
    .filter((s) => s?.archivedAt && isUserFacingGeneralChat(s))
    .slice(0, 40);
}

async function unarchiveGeneralChatSession(aid, sessionId) {
  assertChatNotBusy(sessionId);
  const ans = await rpc("home.unarchiveSession", { accountId: aid, sessionId });
  if (ans.error) throw new Error(errMsg(ans));
}

async function clearCurrentChatTranscript(aid, purpose) {
  const sid = readChatSessionId(purpose);
  if (!sid) throw new Error(t("chat.noSession"));
  assertChatNotBusy(sid);
  const ans = await rpc("home.clearTranscript", { accountId: aid, sessionId: sid });
  if (ans.error) throw new Error(errMsg(ans));
  chatLogForPurpose(purpose).length = 0;
}

async function deleteChatMessage(aid, purpose, messageId) {
  const sid = readChatSessionId(purpose);
  if (!sid) throw new Error(t("chat.noSession"));
  assertChatNotBusy(sid);
  if (!messageId) throw new Error(t("chat.deleteNoId"));
  const ans = await rpc("home.deleteTranscriptMessages", {
    accountId: aid,
    sessionId: sid,
    messageIds: [messageId],
  });
  if (ans.error) throw new Error(errMsg(ans));
  const removed = Number(ans.result?.removed ?? 0);
  if (removed < 1) throw new Error(t("chat.deleteFailed"));
  const log = chatLogForPurpose(purpose);
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i].messageId === messageId) log.splice(i, 1);
  }
}

async function archiveCurrentChat(aid, purpose) {
  const sid = readChatSessionId(purpose);
  if (!sid) throw new Error(t("chat.noSession"));
  assertChatNotBusy(sid);
  const ans = await rpc("home.archiveSession", { accountId: aid, sessionId: sid });
  if (ans.error) throw new Error(errMsg(ans));
  writeChatSessionId(purpose, "");
  chatLogForPurpose(purpose).length = 0;
  if (purpose === "general") pendingNewChatTitle = "";
  try {
    localStorage.removeItem(chatSessionStorageKey(aid, purpose));
  } catch {
    /* ignore */
  }
}

async function removeCurrentChat(aid, purpose) {
  const sid = readChatSessionId(purpose);
  // Pending New chat (no session minted yet) — clear locally.
  if (!sid) {
    if (purpose === "general") {
      pendingNewChatTitle = "";
      chatLog.length = 0;
      try {
        localStorage.removeItem(chatSessionStorageKey(aid, "general"));
      } catch {
        /* ignore */
      }
      return;
    }
    throw new Error(t("chat.noSession"));
  }
  assertChatNotBusy(sid);
  const ans = await rpc("home.removeSession", { accountId: aid, sessionId: sid });
  if (ans.error) throw new Error(errMsg(ans));
  writeChatSessionId(purpose, "");
  chatLogForPurpose(purpose).length = 0;
  if (purpose === "general") pendingNewChatTitle = "";
  try {
    localStorage.removeItem(chatSessionStorageKey(aid, purpose));
  } catch {
    /* ignore */
  }
}

async function archiveGeneralChatSession(aid, sessionId) {
  assertChatNotBusy(sessionId);
  const ans = await rpc("home.archiveSession", { accountId: aid, sessionId });
  if (ans.error) throw new Error(errMsg(ans));
  if (sessionId === chatSessionId) {
    chatSessionId = "";
    chatLog.length = 0;
    try {
      localStorage.removeItem(chatSessionStorageKey(aid, "general"));
    } catch {
      /* ignore */
    }
  }
}

async function removeGeneralChatSession(aid, sessionId) {
  assertChatNotBusy(sessionId);
  const ans = await rpc("home.removeSession", { accountId: aid, sessionId });
  if (ans.error) throw new Error(errMsg(ans));
  if (sessionId === chatSessionId) {
    chatSessionId = "";
    chatLog.length = 0;
    try {
      localStorage.removeItem(chatSessionStorageKey(aid, "general"));
    } catch {
      /* ignore */
    }
  }
}

/** Rename a general chat; locks title so later first-message auto-title won't overwrite. */
async function renameGeneralChatSession(aid, sessionId, title) {
  const ans = await rpc("home.renameSession", {
    accountId: aid,
    sessionId,
    title,
  });
  if (ans.error) throw new Error(errMsg(ans));
  return String(ans.result?.title || title).trim();
}

async function promptRenameGeneralChat(aid, sessionId, currentTitle) {
  if (!aid || !sessionId) return null;
  const initial = currentTitle && currentTitle !== t("chat.untitled") ? currentTitle : "";
  // Tauri/WKWebView blocks window.prompt — use the in-app modal (same as workflows).
  const fields = await promptForm({
    title: t("chat.renameAction"),
    fields: [
      {
        name: "title",
        label: t("chat.renamePrompt"),
        value: initial,
        placeholder: t("chat.untitled"),
      },
    ],
    okLabel: t("chat.renameAction"),
    cancelLabel: t("workflows.cancel"),
  });
  if (!fields) return null;
  const trimmed = String(fields.title || "").trim();
  if (!trimmed) {
    showToast(t("chat.renameEmpty"), "err");
    return null;
  }
  try {
    const title = await renameGeneralChatSession(aid, sessionId, trimmed);
    showToast(t("chat.renameDone"), "ok");
    return title;
  } catch (err) {
    showToast(String(err?.message || err), "err");
    return null;
  }
}

/**
 * System → Profiles (first tab). Design §10.1 accounts / account.detail / §4.2.1.
 * @param {HTMLElement} el
 * @param {(panel: string) => string} shell
 * @param {() => void} wireTabs
 * @param {Array<{ accountId: string, displayName?: string, createdAt?: string }>} accounts
 * @param {string} aid
 */
async function renderSystemProfilesPanel(el, shell, wireTabs, accounts, aid) {
  /** @type {Map<string, { configured?: boolean, mounts?: Array<{ id?: string, displayPath?: string, mode?: string, filesystemRoot?: boolean, active?: boolean }>, mode?: string, displayPath?: string, filesystemRoot?: boolean, active?: boolean }>} */
  const workspaceById = new Map();
  let ownerAccountId = "";
  try {
    const own = await rpc("home.getHouseholdOwner");
    if (!own.error && typeof own.result?.ownerAccountId === "string") {
      ownerAccountId = own.result.ownerAccountId;
    }
  } catch {
    /* ignore */
  }
  await Promise.all(
    accounts.map(async (a) => {
      try {
        const ans = await rpc("home.getWorkspace", { accountId: a.accountId });
        if (!ans.error && ans.result) workspaceById.set(a.accountId, ans.result);
      } catch {
        /* ignore */
      }
    }),
  );

  const refresh = async () => {
    systemTab = "profiles";
    await showView("system");
  };

  const cards =
    accounts.length === 0
      ? `<div class="empty">
          <p>${escapeHtml(t("profile.empty"))}</p>
          <p class="muted">${escapeHtml(t("profile.emptyHint"))}</p>
        </div>`
      : `<ul class="profile-list">${accounts
          .map((a) => {
            const ws = workspaceById.get(a.accountId);
            const mounts = Array.isArray(ws?.mounts)
              ? ws.mounts
              : ws?.configured && ws?.displayPath
                ? [
                    {
                      id: "folder",
                      displayPath: ws.displayPath,
                      mode: ws.mode,
                      filesystemRoot: ws.filesystemRoot,
                      active: ws.active,
                    },
                  ]
                : [];
            const configured = ws?.configured === true && mounts.length > 0;
            const isOwner = Boolean(ownerAccountId && a.accountId === ownerAccountId);
            const isActive = a.accountId === aid;
            const activeDot = isActive
              ? `<span class="conn-dot profile-active-dot" data-state="ok" title="${escapeHtml(
                  t("app.active"),
                )}" aria-label="${escapeHtml(t("app.active"))}"></span>`
              : "";
            const badges = isOwner
              ? `<span class="profile-label profile-label--owner">${escapeHtml(
                  t("profile.ownerBadge"),
                )}</span>`
              : "";
            const others = accounts.filter((o) => o.accountId !== a.accountId);
            const transferRow =
              isOwner && others.length > 0
                ? `<div class="profile-transfer row">
                    <select data-transfer-select="${escapeHtml(a.accountId)}" aria-label="${escapeHtml(
                      t("profile.transferPick"),
                    )}">
                      <option value="">${escapeHtml(t("profile.transferPick"))}</option>
                      ${others
                        .map(
                          (o) =>
                            `<option value="${escapeHtml(o.accountId)}">${escapeHtml(
                              o.displayName || o.accountId,
                            )}</option>`,
                        )
                        .join("")}
                    </select>
                    <button type="button" class="secondary" data-transfer-go="${escapeHtml(
                      a.accountId,
                    )}">${escapeHtml(t("profile.transferGo"))}</button>
                  </div>`
                : "";
            const deleteBtn = !isOwner
              ? `<button type="button" class="secondary" data-delete-account="${escapeHtml(
                  a.accountId,
                )}">${escapeHtml(t("profile.delete"))}</button>`
              : "";
            const rootBtn = isOwner
              ? `<button type="button" class="secondary" data-ws-root="${escapeHtml(
                  a.accountId,
                )}">${escapeHtml(t("profile.workspaceUseRoot"))}</button>`
              : "";
            const mountList = configured
              ? `<ul class="profile-workspace-mounts">${mounts
                  .map((m) => {
                    const bits = [
                      m.mode === "rw" ? t("profile.workspaceRw") : t("profile.workspaceRo"),
                      m.id ? t("profile.workspaceMountId", { id: m.id }) : "",
                      m.filesystemRoot ? t("profile.workspaceWholeMachine") : "",
                      m.active === false ? t("profile.workspaceInactive") : "",
                    ].filter(Boolean);
                    return `<li class="profile-workspace-mount">
                      <div class="profile-workspace-mount-main">
                        <code>${escapeHtml(m.displayPath || "")}</code>
                        <span class="muted profile-workspace-mount-meta">${escapeHtml(
                          bits.join(" · "),
                        )}</span>
                      </div>
                      <button type="button" class="secondary profile-workspace-remove" data-ws-remove="${escapeHtml(
                        a.accountId,
                      )}" data-ws-mount-id="${escapeHtml(m.id || "")}" title="${escapeHtml(
                        t("profile.workspaceRemove"),
                      )}">${escapeHtml(t("profile.workspaceRemove"))}</button>
                    </li>`;
                  })
                  .join("")}</ul>`
              : `<p class="muted profile-workspace-path">${escapeHtml(
                  t("profile.workspaceUnset"),
                )}</p>`;
            return `<li class="profile-card" data-account-card="${escapeHtml(a.accountId)}">
              <div class="profile-card-head">
                <div class="profile-card-identity">
                  <strong class="profile-card-name">${activeDot}${escapeHtml(
                    a.displayName || a.accountId,
                  )}</strong>
                  ${badges ? `<div class="profile-card-badges">${badges}</div>` : ""}
                  <div class="muted profile-card-id">${escapeHtml(a.accountId)}${
                    a.createdAt
                      ? ` · ${escapeHtml(t("profile.addedAt", { date: a.createdAt }))}`
                      : ""
                  }</div>
                  <div class="muted profile-card-tz">${escapeHtml(
                    a.timeZone
                      ? t("profile.timeZoneValue", { tz: a.timeZone })
                      : t("profile.timeZoneUnset"),
                  )}</div>
                </div>
                <div class="profile-card-actions row">
                  <button type="button" class="secondary" data-use="${escapeHtml(
                    a.accountId,
                  )}"${isActive ? " disabled" : ""}>${escapeHtml(t("app.use"))}</button>
                  <button type="button" class="secondary" data-rename-account="${escapeHtml(
                    a.accountId,
                  )}">${escapeHtml(t("profile.rename"))}</button>
                  <button type="button" class="secondary" data-tz-account="${escapeHtml(
                    a.accountId,
                  )}">${escapeHtml(t("profile.timeZoneEdit"))}</button>
                  ${deleteBtn}
                </div>
              </div>
              ${transferRow}
              <div class="profile-workspace">
                <div class="profile-workspace-head">
                  <h4>${escapeHtml(t("profile.workspaceTitle"))}</h4>
                  ${
                    configured
                      ? `<button type="button" class="secondary profile-workspace-clear" data-ws-clear="${escapeHtml(
                          a.accountId,
                        )}">${escapeHtml(t("profile.workspaceClear"))}</button>`
                      : ""
                  }
                </div>
                ${mountList}
                <div class="profile-workspace-add">
                  <span class="muted profile-workspace-add-label">${escapeHtml(
                    t("profile.workspaceAddRow"),
                  )}</span>
                  <div class="row profile-workspace-add-row">
                    <label class="profile-workspace-mode">
                      <span class="visually-hidden">${escapeHtml(t("profile.workspaceMode"))}</span>
                      <select data-ws-mode="${escapeHtml(a.accountId)}">
                        <option value="ro" selected>${escapeHtml(t("profile.workspaceRo"))}</option>
                        <option value="rw">${escapeHtml(t("profile.workspaceRw"))}</option>
                      </select>
                    </label>
                    <button type="button" data-ws-pick="${escapeHtml(a.accountId)}">${escapeHtml(
                      t("profile.workspacePick"),
                    )}</button>
                    ${rootBtn}
                  </div>
                  <details class="profile-workspace-paste">
                    <summary class="muted">${escapeHtml(t("profile.workspaceOrPaste"))}</summary>
                    <div class="row">
                      <input type="text" data-ws-path="${escapeHtml(
                        a.accountId,
                      )}" value="" placeholder="/" autocomplete="off" />
                      <button type="button" class="secondary" data-ws-apply="${escapeHtml(
                        a.accountId,
                      )}">${escapeHtml(t("profile.workspaceApply"))}</button>
                    </div>
                  </details>
                </div>
              </div>
            </li>`;
          })
          .join("")}</ul>`;

  el.innerHTML = shell(`
    <p class="muted profile-panel-intro">${escapeHtml(t("profile.intro"))}</p>
    <p class="muted profile-panel-hint">${escapeHtml(t("profile.workspaceHint"))}</p>
    ${cards}
    <form id="create-acct" class="card profile-add-card">
      <h3>${escapeHtml(t("profile.addTitle"))}</h3>
      <label class="profile-add-field-label" for="create-acct-name">${escapeHtml(
        t("profile.displayName"),
      )}</label>
      <div class="row profile-add-row">
        <input
          id="create-acct-name"
          name="displayName"
          required
          placeholder="${escapeHtml(t("profile.displayNamePlaceholder"))}"
          autocomplete="nickname"
        />
        <button type="submit">${escapeHtml(t("app.add"))}</button>
      </div>
    </form>`);
  wireTabs();

  /**
   * @param {string} accountId
   * @param {string} hostPath
   * @param {"ro"|"rw"} mode
   */
  /** Whole-machine / volume root — POSIX `/`, macOS Data volume, Windows `C:\`… */
  const looksLikeComputerRoot = (hostPath) => {
    const trimmed = String(hostPath || "").trim();
    if (!trimmed) return false;
    if (trimmed === "/" || trimmed === "/System/Volumes/Data") return true;
    return /^[A-Za-z]:[\\/]?$/.test(trimmed);
  };

  const applyWorkspace = async (accountId, hostPath, mode) => {
    const trimmed = String(hostPath || "").trim();
    if (!trimmed) {
      showToast(t("profile.workspaceNeedPath"), "err");
      return;
    }
    const isRoot = looksLikeComputerRoot(trimmed);
    const crossSeat = accountId !== aid;
    if (isRoot) {
      const ok = await confirmDialog({
        title: t("profile.workspaceRootConfirmTitle"),
        body: t("profile.workspaceRootConfirmBody"),
        okLabel: t("profile.workspaceRootConfirmOk"),
      });
      if (!ok) return;
    } else if (crossSeat) {
      const dest = accounts.find((x) => x.accountId === accountId);
      const ok = await confirmDialog({
        title: t("profile.workspaceCrossConfirmTitle"),
        body: t("profile.workspaceCrossConfirmBody", {
          name: dest?.displayName || accountId,
        }),
        okLabel: t("profile.workspaceApply"),
      });
      if (!ok) return;
    }
    const ans = await rpc("home.upsertWorkspaceMount", {
      accountId,
      hostPath: trimmed,
      mode,
    });
    if (ans.error) {
      showToast(errMsg(ans) || t("profile.workspaceFailed"), "err");
      return;
    }
    showToast(
      isRoot ? t("profile.workspaceWholeMachineSet") : t("profile.workspaceSaved"),
    );
    await refresh();
  };

  el.querySelectorAll("[data-use]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-use") || "";
      setAccountId(id);
      const name =
        accounts.find((a) => a.accountId === id)?.displayName || id;
      showToast(t("profile.using", { name }));
      void refresh();
    });
  });

  el.querySelectorAll("[data-transfer-go]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const fromId = btn.getAttribute("data-transfer-go") || "";
      const sel = /** @type {HTMLSelectElement | null} */ (
        el.querySelector(`[data-transfer-select="${CSS.escape(fromId)}"]`)
      );
      const toId = sel?.value || "";
      const dest = accounts.find((a) => a.accountId === toId);
      if (!dest) {
        showToast(t("profile.transferPick"), "err");
        return;
      }
      const ok = await confirmDialog({
        title: t("profile.transferOwnerTitle"),
        body: t("profile.transferOwnerConfirmBody", {
          name: dest.displayName || dest.accountId,
        }),
        okLabel: t("profile.transferOwnerConfirm"),
      });
      if (!ok) return;
      const ans = await rpc("home.transferHouseholdOwner", {
        toAccountId: dest.accountId,
        confirm: true,
      });
      if (ans.error) {
        showToast(errMsg(ans) || t("profile.transferOwnerFailed"), "err");
        return;
      }
      showToast(
        t("profile.transferOwnerDone", {
          name: dest.displayName || dest.accountId,
        }),
      );
      await refresh();
    });
  });

  el.querySelectorAll("[data-ws-pick]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const accountId = btn.getAttribute("data-ws-pick") || "";
      const modeEl = /** @type {HTMLSelectElement | null} */ (
        el.querySelector(`[data-ws-mode="${CSS.escape(accountId)}"]`)
      );
      const mode = modeEl?.value === "rw" ? "rw" : "ro";
      if (!isTauriShell()) {
        showToast(t("profile.workspacePickerUnavailable"), "err");
        return;
      }
      try {
        const picked = await tauriInvoke("pick_workspace_folder");
        if (typeof picked === "string" && picked) {
          await applyWorkspace(accountId, picked, mode);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "err");
      }
    });
  });
  el.querySelectorAll("[data-ws-root]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const accountId = btn.getAttribute("data-ws-root") || "";
      const modeEl = /** @type {HTMLSelectElement | null} */ (
        el.querySelector(`[data-ws-mode="${CSS.escape(accountId)}"]`)
      );
      const mode = modeEl?.value === "rw" ? "rw" : "ro";
      // Ask the daemon (home machine), not navigator.platform — desktop UI
      // must match Windows/Linux/macOS roots on the host running the agent.
      let rootPath = "/";
      try {
        const info = await rpc("home.getHomeFsInfo");
        if (!info.error && info.result) {
          const roots = Array.isArray(info.result.roots) ? info.result.roots : [];
          const platform = info.result.platform;
          if (platform === "win32" || roots.some((r) => /^[A-Za-z]:/.test(String(r)))) {
            const c = roots.find((r) => /^C:[\\/]?$/i.test(String(r || "").trim()));
            rootPath = c || roots[0] || "C:\\";
          } else {
            rootPath = roots[0] || "/";
          }
        }
      } catch {
        rootPath = "/";
      }
      await applyWorkspace(accountId, rootPath, mode);
    });
  });
  el.querySelectorAll("[data-ws-apply]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const accountId = btn.getAttribute("data-ws-apply") || "";
      const pathEl = /** @type {HTMLInputElement | null} */ (
        el.querySelector(`[data-ws-path="${CSS.escape(accountId)}"]`)
      );
      const modeEl = /** @type {HTMLSelectElement | null} */ (
        el.querySelector(`[data-ws-mode="${CSS.escape(accountId)}"]`)
      );
      const mode = modeEl?.value === "rw" ? "rw" : "ro";
      await applyWorkspace(accountId, pathEl?.value || "", mode);
    });
  });
  el.querySelectorAll("[data-ws-remove]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const accountId = btn.getAttribute("data-ws-remove") || "";
      const mountId = btn.getAttribute("data-ws-mount-id") || "";
      if (!mountId) return;
      const ans = await rpc("home.removeWorkspaceMount", {
        accountId,
        id: mountId,
      });
      if (ans.error) {
        showToast(errMsg(ans) || t("profile.workspaceFailed"), "err");
        return;
      }
      showToast(t("profile.workspaceRemoved"));
      await refresh();
    });
  });
  el.querySelectorAll("[data-ws-clear]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const accountId = btn.getAttribute("data-ws-clear") || "";
      const ok = await confirmDialog({
        title: t("profile.workspaceClearTitle"),
        body: t("profile.workspaceClearBody"),
        okLabel: t("profile.workspaceClear"),
      });
      if (!ok) return;
      const ans = await rpc("home.clearWorkspace", { accountId });
      if (ans.error) {
        showToast(errMsg(ans) || t("profile.workspaceFailed"), "err");
        return;
      }
      showToast(t("profile.workspaceCleared"));
      await refresh();
    });
  });

  el.querySelectorAll("[data-rename-account]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const accountId = btn.getAttribute("data-rename-account") || "";
      const acct = accounts.find((a) => a.accountId === accountId);
      if (!acct) return;
      // Tauri/WKWebView blocks window.prompt — use in-app modal (same as chat rename).
      const fields = await promptForm({
        title: t("profile.renameTitle"),
        fields: [
          {
            name: "displayName",
            label: t("profile.renamePrompt"),
            value: acct.displayName || "",
            placeholder: t("profile.displayNamePlaceholder"),
          },
        ],
        okLabel: t("profile.renameSave"),
        cancelLabel: t("workflows.cancel"),
      });
      if (!fields) return;
      const displayName = String(fields.displayName || "").trim();
      if (!displayName) {
        showToast(t("profile.renameFailed"), "err");
        return;
      }
      const ans = await rpc("home.updateAccount", { accountId, displayName });
      if (ans.error) {
        showToast(errMsg(ans) || t("profile.renameFailed"), "err");
        return;
      }
      showToast(t("profile.renameDone", { name: displayName }));
      await refresh();
    });
  });

  el.querySelectorAll("[data-tz-account]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const accountId = btn.getAttribute("data-tz-account") || "";
      const acct = accounts.find((a) => a.accountId === accountId);
      if (!acct) return;
      const fields = await promptForm({
        title: t("profile.timeZoneTitle"),
        fields: [
          {
            name: "timeZone",
            label: t("profile.timeZonePrompt"),
            value: acct.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
            placeholder: "Asia/Shanghai",
          },
        ],
        okLabel: t("profile.timeZoneSave"),
        cancelLabel: t("workflows.cancel"),
      });
      if (!fields) return;
      const timeZone = String(fields.timeZone || "").trim();
      if (!timeZone) {
        showToast(t("profile.timeZoneFailed"), "err");
        return;
      }
      const ans = await rpc("home.updateAccount", { accountId, timeZone });
      if (ans.error) {
        showToast(errMsg(ans) || t("profile.timeZoneFailed"), "err");
        return;
      }
      showToast(t("profile.timeZoneDone", { tz: timeZone }));
      await refresh();
    });
  });

  el.querySelectorAll("[data-delete-account]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const accountId = btn.getAttribute("data-delete-account") || "";
      const acct = accounts.find((a) => a.accountId === accountId);
      if (!acct) return;
      if (ownerAccountId && accountId === ownerAccountId) {
        showToast(t("profile.deleteOwnerBlocked"), "err");
        return;
      }
      const ok = await confirmDialog({
        title: t("profile.deleteTitle"),
        body: t("profile.deleteBody", {
          name: acct.displayName || accountId,
        }),
        okLabel: t("profile.deleteConfirm"),
      });
      if (!ok) return;
      const ans = await rpc("home.deleteAccount", {
        accountId,
        confirm: true,
        force: true,
      });
      if (ans.error) {
        showToast(errMsg(ans) || t("profile.deleteFailed"), "err");
        return;
      }
      if (aid === accountId) setAccountId("");
      showToast(t("profile.deleteDone", { name: acct.displayName || accountId }));
      await refresh();
    });
  });

  document.getElementById("create-acct")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(/** @type {HTMLFormElement} */ (ev.target));
    const displayName = String(fd.get("displayName") || "").trim();
    const ans = await rpc("home.createAccount", { displayName });
    if (ans.error) {
      showToast(errMsg(ans) || t("profile.createFailed"), "err");
      return;
    }
    if (ans.result?.account?.accountId) {
      setAccountId(ans.result.account.accountId);
      showToast(
        t("profile.added", {
          name: ans.result.account.displayName || displayName,
        }),
      );
    }
    await refresh();
  });
}

async function showView(id) {
  // Legacy deep-links → LLM / Connections / Automation / System tabs
  if (id === "harness") {
    // Legacy deep-link: Harness UI is hidden; every profile uses envoy-harness.
    llmTab = "models";
    id = "llm";
  } else if (id === "local" || id === "models" || id === "routing" || id === "memory") {
    llmTab = id;
    id = "llm";
  } else if (
    id === "pairing" ||
    id === "bindings" ||
    id === "channels" ||
    id === "homeassistant" ||
    id === "mqtt"
  ) {
    // Legacy "bindings" / Channel links → combined Channels tab (IM + sender links).
    connectionsTab = id === "bindings" ? "channels" : id;
    id = "connections";
  } else if (id === "smarthome") {
    // Legacy Skills → Smart home → Connections → Home Assistant (bind lives there).
    connectionsTab = "homeassistant";
    id = "connections";
  } else if (id === "skills") {
    automationTab = "skills";
    id = "automation";
  } else if (
    id === "jobs" ||
    id === "heartbeat" ||
    id === "standing" ||
    id === "scenes"
  ) {
    // Legacy Skills-tab deep-links → Schedules hub.
    schedulesTab = id;
    id = "schedulesChat";
  } else if (id === "accounts") {
    // Legacy / top-bar “Manage profiles” → System → Profiles (first tab).
    systemTab = "profiles";
    id = "system";
  } else if (id === "artifacts") {
    systemTab = "files";
    id = "system";
  } else if (id === "doctor") {
    systemTab = "health";
    id = "system";
  } else if (id === "advanced") {
    systemTab = "machine";
    id = "system";
  }
  // Stale in-memory Skills→Workflows tab (pre–top-level nav) → sidebar Workflows.
  if (id === "automation" && /** @type {string} */ (automationTab) === "workflows") {
    automationTab = "skills";
    id = "workflows";
  }
  // Leaving Chat surfaces: drop the doc pane listener (state kept if returning to chat).
  if (!isChatSurface(id)) {
    document.removeEventListener("keydown", onChatDocPaneKey, true);
  }
  activeView = id;
  document.body.dataset.view = id;
  renderNav(id);
  const el = document.getElementById("view");
  el.innerHTML = `<h2>${id}</h2><p>${escapeHtml(t("app.loading"))}</p>`;
  try {
    if (!sock || sock.readyState !== WebSocket.OPEN) {
      el.innerHTML = `<h2>${id}</h2><p>${escapeHtml(t("app.waitingDaemon"))}</p>`;
      return;
    }
    const hasProfile = await ensureProfileGate();
    if (!hasProfile) {
      el.innerHTML = `<h2>${escapeHtml(t("profile.welcome"))}</h2>
        <div class="empty">
          <p>${escapeHtml(t("profile.welcomeHint"))}</p>
          <p class="muted">${escapeHtml(t("profile.welcomeMuted"))}</p>
        </div>`;
      return;
    }
    // First-run LLM checklist (once). Re-open anytime from System → This machine.
    void maybeShowFirstLaunchSetupGuide(accountId());
    await refreshHaHomeChatReady();
    if (id === "homeChat" && !haHomeChatReady) {
      id = "chat";
      activeView = id;
      document.body.dataset.view = id;
    }
    const accounts = await listAccountRows();
    const aid = accountId();
    renderNav(id);

    if (id === "approvals") {
      // Pending approvals live in Chat; keep old deep-links working.
      await showView("chat");
      return;
    }

    if (id === "schedulesChat" && !SCHEDULES_HUB_TABS.has(schedulesTab)) {
      schedulesTab = "chat";
    }
    if (id === "schedulesChat" && schedulesTab !== "chat" && schedulesTab !== "histories") {
      const shell = schedulesHubShell;
      const wireTabs = () => wireSchedulesHubTabs(el);

      if (schedulesTab === "heartbeat") {
        if (!aid) {
          el.innerHTML = shell(`<p>${escapeHtml(t("profile.pick"))}</p>`);
          wireTabs();
          return;
        }
        const hb = await rpc("home.getHeartbeatConfig", { accountId: aid });
        if (hb.error) {
          el.innerHTML = shell(`<p class="le-error">${escapeHtml(errMsg(hb))}</p>`);
          wireTabs();
          return;
        }
        const cfg = hb.result || {};
        const everyMin = Math.max(1, Math.round((cfg.everyMs || 1_800_000) / 60_000));
        const minMin = Math.max(1, Math.round((cfg.minEveryMs || 900_000) / 60_000));
        el.innerHTML = shell(`
          ${automationHowtoHtml({
            id: "heartbeat-howto",
            titleKey: "heartbeat.howtoTitle",
            whatKey: "heartbeat.howtoWhat",
            canKey: "heartbeat.howtoCan",
            bulletKeys: [
              "heartbeat.howtoCan1",
              "heartbeat.howtoCan2",
              "heartbeat.howtoCan3",
            ],
          })}
          <form id="hb-form" class="stack-form">
            <h3>${escapeHtml(t("heartbeat.title"))}</h3>
            <label class="check-row"><input type="checkbox" name="enabled" ${cfg.enabled ? "checked" : ""}/> ${escapeHtml(t("heartbeat.enabled"))}</label>
            <label>${escapeHtml(t("heartbeat.everyMin"))}
              <input type="number" name="everyMin" min="${minMin}" step="1" value="${everyMin}" />
            </label>
            <p class="muted">${escapeHtml(t("heartbeat.minHint", { min: String(minMin) }))}</p>
            <label>${escapeHtml(t("heartbeat.prompt"))}
              <textarea name="prompt" rows="4">${escapeHtml(cfg.prompt || "")}</textarea>
            </label>
            <button type="submit" class="primary">${escapeHtml(t("heartbeat.save"))}</button>
          </form>
          <div id="hb-banner"></div>
        `);
        wireTabs();
        const form = el.querySelector("#hb-form");
        const setBanner = (html) => {
          const b = el.querySelector("#hb-banner");
          if (b) b.innerHTML = html;
        };
        form?.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const fd = new FormData(form);
          const enabled = fd.get("enabled") === "on";
          const everyMinVal = Number(fd.get("everyMin") || everyMin);
          const prompt = String(fd.get("prompt") || "").trim();
          const ans = await rpc("home.setHeartbeatConfig", {
            accountId: aid,
            enabled,
            everyMs: Math.round(everyMinVal * 60_000),
            ...(prompt ? { prompt } : {}),
          });
          if (ans.error) {
            setBanner(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
            return;
          }
          setBanner(`<p class="muted">${escapeHtml(t("heartbeat.saved"))}</p>`);
          schedulesTab = "heartbeat";
          await showView("schedulesChat");
        });
        return;
      }

      if (schedulesTab === "scenes") {
        if (!aid) {
          el.innerHTML = shell(`<p>${escapeHtml(t("profile.pick"))}</p>`);
          wireTabs();
          return;
        }
        const [listed, sourcesBody, privBody] = await Promise.all([
          rpc("home.listStandingOrders", { accountId: aid }),
          rpc("home.listSources", {}),
          rpc("home.getPrivacyMode", { accountId: aid }).catch(() => null),
        ]);
        if (listed.error) {
          el.innerHTML = shell(`<p class="le-error">${escapeHtml(errMsg(listed))}</p>`);
          wireTabs();
          return;
        }
        const privacy =
          privBody && !privBody.error
            ? {
                enabled: privBody.result?.enabled === true,
                blockSmartHomeEgress: privBody.result?.blockSmartHomeEgress !== false,
              }
            : null;
        const presenceGate = assertPresenceSceneAllowed(privacy);
        const sources = Array.isArray(sourcesBody.result?.sources)
          ? sourcesBody.result.sources
          : [];
        // putStandingOrder requires source bound to this seat (not merely shared).
        const boundSources = sources.filter(
          (s) => s && s.bound === true && s.accountId === aid && s.sourceId,
        );
        const sceneOrders = (listed.result?.orders || []).filter((o) =>
          isSceneStandingOrderId(o.id),
        );
        const rows = sceneOrders.length
          ? `<ul class="sys-list">${sceneOrders
              .map((o) => {
                const when =
                  o.when && typeof o.when === "object" ? o.when : null;
                const whenKind = when?.kind ? String(when.kind) : "?";
                let whenLabel = whenKind;
                if (whenKind === "cron" && when?.cronExpr) {
                  whenLabel = humanCronExprLabel(String(when.cronExpr));
                } else if (whenKind === "smarthome_event") {
                  whenLabel = t("scenes.source");
                }
                return `<li class="sys-row">
                  <div class="sys-row-main">
                    <span class="sys-row-title">${escapeHtml(o.name || o.id)}</span>
                    <span class="sys-row-meta muted">${escapeHtml(whenLabel)}${
                      o.enabled ? "" : ` · ${escapeHtml(t("standing.disabled"))}`
                    }</span>
                  </div>
                  <div class="sys-row-actions">
                    <button type="button" class="secondary" data-scene-toggle="${escapeHtml(o.id)}" data-en="${o.enabled ? "1" : "0"}">${escapeHtml(
                      o.enabled ? t("standing.disable") : t("standing.enable"),
                    )}</button>
                    <button type="button" class="secondary" data-scene-remove="${escapeHtml(o.id)}">${escapeHtml(t("standing.remove"))}</button>
                  </div>
                </li>`;
              })
              .join("")}</ul>`
          : `<p class="muted">${escapeHtml(t("scenes.none"))}</p>`;
        const tplOpts = SCENE_TEMPLATES.map(
          (tpl) =>
            `<option value="${escapeHtml(tpl.id)}">${escapeHtml(t(tpl.nameKey))}</option>`,
        ).join("");
        const sourceOpts = boundSources.length
          ? boundSources
              .map((s) => {
                const sid = String(s.sourceId || "");
                const label = String(s.displayName || sid);
                return `<option value="${escapeHtml(sid)}">${escapeHtml(label)}</option>`;
              })
              .join("")
          : `<option value="">${escapeHtml(t("scenes.noSources"))}</option>`;
        const grantable = grantableActuateObjects(sources, aid);
        el.innerHTML = shell(`
          ${automationHowtoHtml({
            id: "scenes-howto",
            titleKey: "scenes.howtoTitle",
            whatKey: "scenes.howtoWhat",
            canKey: "scenes.howtoCan",
            bulletKeys: [
              "scenes.howtoCan1",
              "scenes.howtoCan2",
              "scenes.howtoCan3",
              "scenes.howtoCan4",
            ],
          })}
          ${
            presenceGate.ok
              ? ""
              : `<p class="muted">${escapeHtml(t("scenes.privacyRequired"))}</p>`
          }
          ${rows}
          <h4>${escapeHtml(t("scenes.addTitle"))}</h4>
          <form id="scene-form" class="stack-form">
            <label>${escapeHtml(t("scenes.template"))}
              <select name="templateId" id="scene-template">${tplOpts}</select>
            </label>
            <p class="muted" id="scene-tpl-hint"></p>
            <label>${escapeHtml(t("scenes.name"))}
              <input type="text" name="name" id="scene-name" maxlength="120" placeholder="" />
            </label>
            <label id="scene-when-kind-wrap" hidden>${escapeHtml(t("scenes.whenKind"))}
              <select name="whenKind" id="scene-when-kind">
                <option value="cron">${escapeHtml(t("scenes.whenTime"))}</option>
                <option value="smarthome_event">${escapeHtml(t("scenes.whenPresence"))}</option>
              </select>
            </label>
            <div id="scene-cron-wrap">${cronScheduleFieldHtml({
              inputId: "scene-cron",
              name: "cron",
              value: "",
            })}</div>
            <label id="scene-source-wrap" hidden>${escapeHtml(t("scenes.source"))}
              <select name="sourceId" id="scene-source">${sourceOpts}</select>
            </label>
            <label id="scene-prompt-wrap" hidden>${escapeHtml(t("scenes.prompt"))}
              <textarea name="prompt" id="scene-prompt" rows="4"></textarea>
            </label>
            <p class="muted" id="scene-prompt-hint" hidden>${escapeHtml(t("scenes.promptHint"))}</p>
            <label id="scene-message-wrap" hidden>${escapeHtml(t("scenes.notifyMessage"))}
              <textarea name="message" id="scene-message" rows="2"></textarea>
            </label>
            <div id="scene-grants-slot">${unattendedGrantPanelHtml(grantable)}</div>
            <button type="submit" class="primary">${escapeHtml(t("scenes.add"))}</button>
          </form>
          <div id="scene-banner"></div>
        `);
        wireTabs();
        wireCronScheduleExamples(el);
        const setBanner = (html) => {
          const b = el.querySelector("#scene-banner");
          if (b) b.innerHTML = html;
        };
        /** Last template id we synced instruction fields for — refill on change only. */
        let lastSceneTplId = "";
        const syncTplUi = () => {
          const sel = /** @type {HTMLSelectElement | null} */ (
            document.getElementById("scene-template")
          );
          const tpl = SCENE_TEMPLATES.find((x) => x.id === sel?.value) || SCENE_TEMPLATES[0];
          const hint = document.getElementById("scene-tpl-hint");
          if (hint && tpl) hint.textContent = t(tpl.hintKey);
          const cronWrap = document.getElementById("scene-cron-wrap");
          const sourceWrap = document.getElementById("scene-source-wrap");
          const whenKindWrap = document.getElementById("scene-when-kind-wrap");
          const promptWrap = document.getElementById("scene-prompt-wrap");
          const promptHint = document.getElementById("scene-prompt-hint");
          const messageWrap = document.getElementById("scene-message-wrap");
          const whenKindSel = /** @type {HTMLSelectElement | null} */ (
            document.getElementById("scene-when-kind")
          );
          const cronInput = /** @type {HTMLInputElement | null} */ (
            document.getElementById("scene-cron")
          );
          const promptInput = /** @type {HTMLTextAreaElement | null} */ (
            document.getElementById("scene-prompt")
          );
          const messageInput = /** @type {HTMLTextAreaElement | null} */ (
            document.getElementById("scene-message")
          );
          const isCustom = tpl?.id === "custom";
          const isNotify = tpl?.actionKind === "notify";
          const grantsSlot = document.getElementById("scene-grants-slot");
          if (whenKindWrap) whenKindWrap.hidden = !isCustom;
          if (promptWrap) promptWrap.hidden = isNotify;
          if (promptHint) promptHint.hidden = isNotify;
          if (messageWrap) messageWrap.hidden = !isNotify;
          if (grantsSlot) grantsSlot.hidden = !!isNotify;
          const tplChanged = tpl?.id !== lastSceneTplId;
          if (tplChanged) lastSceneTplId = tpl?.id || "";
          if (isCustom) {
            const wk = whenKindSel?.value === "smarthome_event" ? "smarthome_event" : "cron";
            if (cronWrap) cronWrap.hidden = wk !== "cron";
            if (sourceWrap) sourceWrap.hidden = wk !== "smarthome_event";
            if (cronInput && (tplChanged || !cronInput.value)) {
              cronInput.value = tpl.cronExpr || "0 9 * * *";
            }
            if (promptInput && tplChanged) promptInput.value = "";
          } else if (tpl?.whenKind === "cron") {
            if (cronWrap) cronWrap.hidden = false;
            if (sourceWrap) sourceWrap.hidden = true;
            if (cronInput && tplChanged) cronInput.value = tpl.cronExpr || "";
          } else {
            if (cronWrap) cronWrap.hidden = true;
            if (sourceWrap) sourceWrap.hidden = false;
          }
          if (tplChanged) {
            if (isNotify) {
              if (messageInput) messageInput.value = tpl.message || "";
              if (promptInput) promptInput.value = "";
            } else {
              if (promptInput) promptInput.value = tpl.prompt || "";
              if (messageInput) messageInput.value = "";
            }
          }
        };
        syncTplUi();
        document.getElementById("scene-template")?.addEventListener("change", syncTplUi);
        document.getElementById("scene-when-kind")?.addEventListener("change", syncTplUi);
        el.querySelector("#scene-form")?.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const fd = new FormData(/** @type {HTMLFormElement} */ (ev.target));
          const templateId = String(fd.get("templateId") || "");
          const tpl = SCENE_TEMPLATES.find((x) => x.id === templateId);
          if (!tpl) return;
          const isCustom = tpl.id === "custom";
          const isNotify = tpl.actionKind === "notify";
          const whenKind = isCustom
            ? String(fd.get("whenKind") || "cron") === "smarthome_event"
              ? "smarthome_event"
              : "cron"
            : tpl.whenKind;
          const needsPresence =
            whenKind === "smarthome_event" || tpl.presenceAware === true;
          if (needsPresence) {
            const gate = assertPresenceSceneAllowed(privacy);
            if (!gate.ok) {
              setBanner(`<p class="le-error">${escapeHtml(t("scenes.privacyRequired"))}</p>`);
              return;
            }
          }
          const name = String(fd.get("name") || "").trim();
          const prompt = String(fd.get("prompt") || "").trim();
          const message = String(fd.get("message") || "").trim();
          if (isCustom && !name) {
            setBanner(`<p class="le-error">${escapeHtml(t("scenes.nameRequired"))}</p>`);
            return;
          }
          if (!isNotify && !prompt) {
            setBanner(`<p class="le-error">${escapeHtml(t("scenes.promptRequired"))}</p>`);
            return;
          }
          try {
            const built = buildStandingOrderFromScene(tpl, {
              name: name || t(tpl.nameKey),
              cronExpr: String(fd.get("cron") || "").trim(),
              sourceId: String(fd.get("sourceId") || "").trim(),
              ...(isCustom ? { whenKind } : {}),
              ...(isNotify ? { message } : { prompt }),
            });
            const ans = await rpc("home.putStandingOrder", {
              accountId: aid,
              id: built.id,
              name: built.name,
              enabled: true,
              when: built.when,
              action: built.action,
            });
            if (ans.error) {
              setBanner(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
              return;
            }
            if (!isNotify) {
              const grants = collectUnattendedGrantsFromForm(fd, grantable);
              if (grants.length) {
                const gAns = await rpc("home.putUnattendedGrants", {
                  accountId: aid,
                  grants,
                });
                if (gAns.error) {
                  // Roll back the scene so we never leave an enabled rule without its grants.
                  const createdId =
                    ans.result &&
                    typeof ans.result === "object" &&
                    typeof /** @type {{ order?: { id?: string } }} */ (ans.result).order?.id ===
                      "string"
                      ? /** @type {{ order: { id: string } }} */ (ans.result).order.id
                      : built.id;
                  await rpc("home.removeStandingOrder", {
                    accountId: aid,
                    id: createdId,
                  });
                  setBanner(
                    `<p class="le-error">${escapeHtml(
                      t("scenes.grantsFailed", { error: errMsg(gAns) }),
                    )}</p>`,
                  );
                  return;
                }
              }
            }
            schedulesTab = "scenes";
            await showView("schedulesChat");
          } catch (err) {
            setBanner(
              `<p class="le-error">${escapeHtml(err instanceof Error ? err.message : String(err))}</p>`,
            );
          }
        });
        el.querySelectorAll("[data-scene-toggle]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const id = btn.getAttribute("data-scene-toggle");
            const en = btn.getAttribute("data-en") === "1";
            const ans = await rpc("home.setStandingOrderEnabled", {
              accountId: aid,
              id,
              enabled: !en,
            });
            if (ans.error) {
              setBanner(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
              return;
            }
            schedulesTab = "scenes";
            await showView("schedulesChat");
          });
        });
        el.querySelectorAll("[data-scene-remove]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const id = btn.getAttribute("data-scene-remove");
            // Tauri/WKWebView blocks window.confirm (returns false silently).
            if (
              !(await confirmDialog({
                title: t("standing.remove"),
                body: t("standing.confirmRemove"),
                okLabel: t("standing.remove"),
                danger: true,
              }))
            ) {
              return;
            }
            const ans = await rpc("home.removeStandingOrder", { accountId: aid, id });
            if (ans.error) {
              setBanner(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
              return;
            }
            schedulesTab = "scenes";
            await showView("schedulesChat");
          });
        });
        return;
      }

      if (schedulesTab === "standing") {
        if (!aid) {
          el.innerHTML = shell(`<p>${escapeHtml(t("profile.pick"))}</p>`);
          wireTabs();
          return;
        }
        const [listed, sourcesBody] = await Promise.all([
          rpc("home.listStandingOrders", { accountId: aid }),
          rpc("home.listSources", {}),
        ]);
        if (listed.error) {
          el.innerHTML = shell(`<p class="le-error">${escapeHtml(errMsg(listed))}</p>`);
          wireTabs();
          return;
        }
        const standingSources = Array.isArray(sourcesBody.result?.sources)
          ? sourcesBody.result.sources
          : [];
        const standingGrantable = grantableActuateObjects(standingSources, aid);
        // Scenes live under the Scenes hub tab — keep Household rules non-scene only.
        const orders = (listed.result?.orders || []).filter(
          (o) => !isSceneStandingOrderId(o.id),
        );
        const rows = orders.length
          ? `<ul class="sys-list">${orders
              .map((o) => {
                const when =
                  o.when && typeof o.when === "object" ? o.when : null;
                const whenKind = when?.kind ? String(when.kind) : "?";
                let whenLabel = whenKind;
                if (whenKind === "cron" && when?.cronExpr) {
                  whenLabel = humanCronExprLabel(String(when.cronExpr));
                } else if (whenKind === "smarthome_event") {
                  whenLabel = t("scenes.source");
                } else if (whenKind === "channel_event") {
                  whenLabel = whenKind;
                }
                return `<li class="sys-row">
                  <div class="sys-row-main">
                    <span class="sys-row-title">${escapeHtml(o.name || o.id)}</span>
                    <span class="sys-row-meta muted">${escapeHtml(whenLabel)}${
                      o.enabled ? "" : ` · ${escapeHtml(t("standing.disabled"))}`
                    }</span>
                  </div>
                  <div class="sys-row-actions">
                    <button type="button" class="secondary" data-so-toggle="${escapeHtml(o.id)}" data-en="${o.enabled ? "1" : "0"}">${escapeHtml(
                      o.enabled ? t("standing.disable") : t("standing.enable"),
                    )}</button>
                    <button type="button" class="secondary" data-so-remove="${escapeHtml(o.id)}">${escapeHtml(t("standing.remove"))}</button>
                  </div>
                </li>`;
              })
              .join("")}</ul>`
          : `<p class="muted">${escapeHtml(t("standing.none"))}</p>`;
        el.innerHTML = shell(`
          ${automationHowtoHtml({
            id: "standing-howto",
            titleKey: "standing.howtoTitle",
            whatKey: "standing.howtoWhat",
            canKey: "standing.howtoCan",
            bulletKeys: [
              "standing.howtoCan1",
              "standing.howtoCan2",
              "standing.howtoCan3",
              "standing.exampleTime",
              "standing.exampleEvent",
              "standing.exampleNotify",
            ],
          })}
          ${rows}
          <h4>${escapeHtml(t("standing.addTitle"))}</h4>
          <form id="so-form" class="stack-form">
            <label>${escapeHtml(t("standing.name"))}
              <input type="text" name="name" required maxlength="120" />
            </label>
            ${cronScheduleFieldHtml({ inputId: "so-cron", name: "cron" })}
            <label>${escapeHtml(t("standing.prompt"))}
              <textarea name="prompt" rows="3" required></textarea>
            </label>
            ${unattendedGrantPanelHtml(standingGrantable, {
              titleKey: "standing.unattendedTitle",
              hintKey: "standing.unattendedHint",
            })}
            <button type="submit" class="primary">${escapeHtml(t("standing.add"))}</button>
          </form>
          <div id="so-banner"></div>
        `);
        wireTabs();
        wireCronScheduleExamples(el);
        const setBanner = (html) => {
          const b = el.querySelector("#so-banner");
          if (b) b.innerHTML = html;
        };
        el.querySelector("#so-form")?.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const fd = new FormData(/** @type {HTMLFormElement} */ (ev.target));
          const name = String(fd.get("name") || "").trim();
          const cron = String(fd.get("cron") || "").trim();
          const prompt = String(fd.get("prompt") || "").trim();
          if (!name || !cron || !prompt) return;
          const ans = await rpc("home.putStandingOrder", {
            accountId: aid,
            name,
            enabled: true,
            when: { kind: "cron", cronExpr: cron },
            action: { kind: "agentTurn", prompt },
          });
          if (ans.error) {
            setBanner(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
            return;
          }
          const grants = collectUnattendedGrantsFromForm(fd, standingGrantable);
          if (grants.length) {
            const gAns = await rpc("home.putUnattendedGrants", {
              accountId: aid,
              grants,
            });
            if (gAns.error) {
              const createdId =
                ans.result &&
                typeof ans.result === "object" &&
                typeof /** @type {{ order?: { id?: string } }} */ (ans.result).order?.id ===
                  "string"
                  ? /** @type {{ order: { id: string } }} */ (ans.result).order.id
                  : "";
              if (createdId) {
                await rpc("home.removeStandingOrder", {
                  accountId: aid,
                  id: createdId,
                });
              }
              setBanner(
                `<p class="le-error">${escapeHtml(
                  t("standing.grantsFailed", { error: errMsg(gAns) }),
                )}</p>`,
              );
              return;
            }
          }
          schedulesTab = "standing";
          await showView("schedulesChat");
        });
        el.querySelectorAll("[data-so-toggle]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const id = btn.getAttribute("data-so-toggle");
            const en = btn.getAttribute("data-en") === "1";
            const ans = await rpc("home.setStandingOrderEnabled", {
              accountId: aid,
              id,
              enabled: !en,
            });
            if (ans.error) {
              setBanner(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
              return;
            }
            schedulesTab = "standing";
            await showView("schedulesChat");
          });
        });
        el.querySelectorAll("[data-so-remove]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const id = btn.getAttribute("data-so-remove");
            // Tauri/WKWebView blocks window.confirm (returns false silently).
            if (
              !(await confirmDialog({
                title: t("standing.remove"),
                body: t("standing.confirmRemove"),
                okLabel: t("standing.remove"),
                danger: true,
              }))
            ) {
              return;
            }
            const ans = await rpc("home.removeStandingOrder", { accountId: aid, id });
            if (ans.error) {
              setBanner(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
              return;
            }
            schedulesTab = "standing";
            await showView("schedulesChat");
          });
        });
        return;
      }

      if (schedulesTab === "jobs") {
        if (!aid) {
          el.innerHTML = shell(`<p>${escapeHtml(t("profile.pick"))}</p>`);
          wireTabs();
          return;
        }
        const [listed, wfBody, toolsBody, sourcesBody] = await Promise.all([
          rpc("home.listSchedules", { accountId: aid }),
          rpc("home.listWorkflows", { accountId: aid }),
          rpc("home.listWorkflowTools", { accountId: aid }),
          rpc("home.listSources", {}),
        ]);
        if (listed.error) {
          el.innerHTML = shell(
            `<p class="le-error">${escapeHtml(errMsg(listed))}</p>`,
          );
          wireTabs();
          return;
        }
        /** @type {Array<{ id: string, name: string, enabled: boolean, kind: string, source: string, payloadKind?: string, message?: string, workflowId?: string, toolName?: string, nextRunAt?: string, lastStatus?: string, timeZone?: string, cronExpr?: string, everyMs?: number, whenInstant?: string }>} */
        const jobs = (listed.result?.jobs || []).filter((j) => j.payloadKind !== "system");
        const repeatingJobs = jobs.filter((j) => j.kind === "cron" || j.kind === "every");
        const onceJobs = jobs.filter((j) => j.kind === "at");
        const workflows = (wfBody.result?.workflows || []).filter((w) => !isDemoWorkflowId(w.id));
        const readyTools = (toolsBody.result?.tools || []).filter((r) => r.available !== false);
        // Household: any bound device is usable by any profile (Design 2026-10-16l).
        const boundObjects = (sourcesBody.result?.sources || []).filter(
          (s) => s.bound && s.accountId,
        );
        const objectIdOptions = boundObjects
          .map((s) => {
            const oid = `${s.channel}:${s.sourceId}`;
            const label = s.displayName ? `${s.displayName} (${oid})` : oid;
            return `<option value="${escapeHtml(oid)}">${escapeHtml(label)}</option>`;
          })
          .join("");
        const payloadLabel = (kind) => {
          if (kind === "workflow") return t("jobs.payloadWorkflow");
          if (kind === "tool") return t("jobs.payloadTool");
          if (kind === "agentTurn") return t("jobs.payloadAgent");
          return t("jobs.payloadNotify");
        };
        const formatNext = (iso) => formatScheduleWhen(iso);
        const DOW_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
        /** @param {{ kind?: string, cronExpr?: string, everyMs?: number, whenInstant?: string, timeZone?: string, nextRunAt?: string }} j */
        const formatJobWhen = (j) => {
          const tz = j.timeZone ? ` · ${j.timeZone}` : "";
          if (j.kind === "every" && typeof j.everyMs === "number" && j.everyMs > 0) {
            const sec = Math.round(j.everyMs / 1000);
            if (sec < 120) return `${t("jobs.kindEvery")} ${sec}s${tz}`;
            const min = Math.round(sec / 60);
            if (min < 120) return `${t("jobs.kindEvery")} ${min}m${tz}`;
            const hr = Math.round(min / 60);
            return `${t("jobs.kindEvery")} ${hr}h${tz}`;
          }
          if (j.kind === "cron" && j.cronExpr) {
            const parts = String(j.cronExpr).trim().split(/\s+/);
            if (parts.length >= 5) {
              const [min, hour, dom, mon, dow] = parts;
              const clock =
                hour !== "*" && min !== "*"
                  ? `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`
                  : j.cronExpr;
              if (dom === "*" && mon === "*" && dow === "*") {
                return `${t("jobs.kindDaily")} ${clock}${tz}`;
              }
              if (dom === "*" && mon === "*" && dow === "1-5") {
                return `${t("jobs.kindWeekdays")} ${clock}${tz}`;
              }
              if (dom === "*" && mon === "*" && /^\d$/.test(dow || "")) {
                return `${t("jobs.kindWeekly")} ${DOW_SHORT[Number(dow)] || dow} ${clock}${tz}`;
              }
              if (dom !== "*" && mon === "*" && dow === "*") {
                return `${t("jobs.kindMonthly")} ${t("jobs.dayOfMonth").replace("{d}", dom)} ${clock}${tz}`;
              }
              if (dom !== "*" && mon !== "*" && dow === "*") {
                return `${t("jobs.kindYearly")} ${mon}/${dom} ${clock}${tz}`;
              }
              return `${t("jobs.kindRepeating")} ${j.cronExpr}${tz}`;
            }
          }
          if (j.kind === "at") {
            return `${t("jobs.kindOnce")} · ${formatNext(j.whenInstant || j.nextRunAt)}${tz}`;
          }
          return j.kind === "cron" || j.kind === "every"
            ? t("jobs.kindRepeating")
            : t("jobs.kindOnce");
        };
        const wfOptions = workflows
          .map((w) => `<option value="${escapeHtml(w.id)}">${escapeHtml(w.id)}</option>`)
          .join("");
        /** @type {Map<string, (typeof readyTools)[number]>} */
        const toolByName = new Map(readyTools.map((r) => [r.name, r]));
        const toolOptions = readyTools
          .map(
            (r) =>
              `<option value="${escapeHtml(r.name)}" title="${escapeHtml(r.summary || "")}">${escapeHtml(r.name)}</option>`,
          )
          .join("");
        /** @param {typeof jobs} list @param {string} emptyKey */
        const renderJobRows = (list, emptyKey) =>
          list.length
            ? list
                .map((j) => {
                  const synced = j.source === "workflow";
                  const title =
                    j.name || j.message || j.workflowId || j.toolName || j.id;
                  const badge = synced
                    ? `<span class="job-badge" title="${escapeHtml(t("jobs.syncedHint"))}">${escapeHtml(t("jobs.badgeWorkflow"))}</span>`
                    : "";
                  const status =
                    j.lastStatus === "ok"
                      ? `<span class="status-pill ok">${escapeHtml(t("jobs.statusOk"))}</span>`
                      : j.lastStatus === "error"
                        ? `<span class="status-pill warn">${escapeHtml(t("jobs.statusError"))}</span>`
                        : j.lastStatus === "skipped"
                          ? `<span class="status-pill">${escapeHtml(t("jobs.statusSkipped"))}</span>`
                          : "";
                  const removeBtn = synced
                    ? ""
                    : `<button type="button" class="secondary" data-act="remove">${escapeHtml(t("app.remove"))}</button>`;
                  const editBtn = synced
                    ? ""
                    : `<button type="button" class="secondary" data-act="edit">${escapeHtml(t("jobs.edit"))}</button>`;
                  return `<li class="job-row" data-id="${escapeHtml(j.id)}" data-source="${escapeHtml(j.source || "user")}" data-name="${escapeHtml(j.name || "")}" data-message="${escapeHtml(j.message || "")}" data-payload="${escapeHtml(j.payloadKind || "notify")}">
              <div class="job-row-main">
                <strong>${escapeHtml(title)} ${badge}</strong>
                <span class="muted job-row-meta">${escapeHtml(formatJobWhen(j))} · ${escapeHtml(payloadLabel(j.payloadKind || "notify"))}${
                  j.workflowId ? ` · <code>${escapeHtml(j.workflowId)}</code>` : ""
                }${j.toolName ? ` · <code>${escapeHtml(j.toolName)}</code>` : ""} · ${escapeHtml(t("jobs.next"))}: ${escapeHtml(formatNext(j.nextRunAt))} ${status}</span>
                ${synced ? `<span class="muted job-synced-hint">${escapeHtml(t("jobs.syncedHint"))}</span>` : ""}
              </div>
              <span class="row job-row-actions">
                <button type="button" data-act="toggle" data-en="${j.enabled ? "0" : "1"}">${escapeHtml(j.enabled ? t("app.disable") : t("app.enable"))}</button>
                <button type="button" data-act="run">${escapeHtml(t("app.run"))}</button>
                ${editBtn}
                ${removeBtn}
              </span>
            </li>`;
                })
                .join("")
            : `<li class="muted">${escapeHtml(t(emptyKey))}</li>`;
        /** @type {"repeating" | "once"} */
        let jobListView = "repeating";
        el.innerHTML = shell(`
          ${automationHowtoHtml({
            id: "jobs-howto",
            titleKey: "jobs.howtoTitle",
            whatKey: "jobs.howtoWhat",
            canKey: "jobs.howtoCan",
            bulletKeys: [
              "jobs.howtoCan1",
              "jobs.howtoCan2",
              "jobs.howtoCan3",
              "jobs.howtoCan4",
            ],
          })}
          <div id="job-banner" class="le-section-msg"></div>
          <div class="card job-create">
            <h3>${escapeHtml(t("jobs.createTitle"))}</h3>
            <div class="job-mode-toggle" role="tablist" aria-label="${escapeHtml(t("jobs.modeLabel"))}">
              <button type="button" class="secondary is-active" data-job-mode="notify">${escapeHtml(t("jobs.modeReminder"))}</button>
              <button type="button" class="secondary" data-job-mode="workflow">${escapeHtml(t("jobs.modeWorkflow"))}</button>
              <button type="button" class="secondary" data-job-mode="tool">${escapeHtml(t("jobs.modeTool"))}</button>
              <button type="button" class="secondary" data-job-mode="agentTurn">${escapeHtml(t("jobs.modeAgent"))}</button>
            </div>
            <label class="job-when-label">${escapeHtml(t("jobs.when"))}
              <span class="job-when-row">
                <input id="job-when-text" type="text" required placeholder="${escapeHtml(t("jobs.whenPlaceholder"))}" />
                <button type="button" class="secondary" id="job-preview">${escapeHtml(t("jobs.preview"))}</button>
              </span>
            </label>
            <p class="muted job-resolved" id="job-resolved" hidden></p>
            <div class="job-mode-pane" data-job-pane="notify">
              <label>${escapeHtml(t("jobs.message"))}
                <input id="job-message" type="text" placeholder="${escapeHtml(t("jobs.messagePlaceholder"))}" />
              </label>
            </div>
            <div class="job-mode-pane" data-job-pane="workflow" hidden>
              <label>${escapeHtml(t("jobs.pickWorkflow"))}
                <select id="job-workflow-id">
                  <option value="">${escapeHtml(t("jobs.pickWorkflowPlaceholder"))}</option>
                  ${wfOptions}
                </select>
              </label>
              ${
                workflows.length
                  ? ""
                  : `<p class="muted">${escapeHtml(t("jobs.noWorkflows"))}</p>`
              }
            </div>
            <div class="job-mode-pane" data-job-pane="tool" hidden>
              <label>${escapeHtml(t("jobs.pickTool"))}
                <select id="job-tool-name">
                  <option value="">${escapeHtml(t("jobs.pickToolPlaceholder"))}</option>
                  ${toolOptions}
                </select>
              </label>
              <p class="muted job-tool-summary" id="job-tool-summary" hidden></p>
              <div class="job-tool-args" id="job-tool-args" hidden></div>
              ${
                readyTools.length
                  ? ""
                  : `<p class="muted">${escapeHtml(t("jobs.noTools"))}</p>`
              }
            </div>
            <div class="job-mode-pane" data-job-pane="agentTurn" hidden>
              <label>${escapeHtml(t("jobs.agentPrompt"))}
                <textarea id="job-agent-prompt" rows="3" placeholder="${escapeHtml(t("jobs.agentPromptPlaceholder"))}"></textarea>
              </label>
              <p class="muted">${escapeHtml(t("jobs.agentHint"))}</p>
            </div>
            <div class="row job-create-actions">
              <button type="button" id="job-create">${escapeHtml(t("jobs.createAction"))}</button>
            </div>
          </div>
          <div class="job-view-toggle" role="tablist" aria-label="${escapeHtml(t("jobs.listViews"))}">
            <button type="button" class="secondary is-active" data-job-view="repeating">${escapeHtml(t("jobs.tabRepeating"))} (${repeatingJobs.length})</button>
            <button type="button" class="secondary" data-job-view="once">${escapeHtml(t("jobs.tabOnce"))} (${onceJobs.length})</button>
          </div>
          <p class="muted job-histories-link">${escapeHtml(t("jobs.historiesMovedHint"))} <button type="button" class="linkish" id="jobs-open-histories">${escapeHtml(t("schedulesChat.tabHistories"))}</button></p>
          <ul class="job-list" id="job-list-repeating" data-job-view-pane="repeating">${renderJobRows(repeatingJobs, "jobs.noneRepeating")}</ul>
          <ul class="job-list" id="job-list-once" data-job-view-pane="once" hidden>${renderJobRows(onceJobs, "jobs.noneOnce")}</ul>`);
        wireTabs();
        const setJobListView = (view) => {
          jobListView = view;
          el.querySelectorAll("[data-job-view]").forEach((btn) => {
            btn.classList.toggle("is-active", btn.getAttribute("data-job-view") === view);
          });
          el.querySelectorAll("[data-job-view-pane]").forEach((pane) => {
            const show = pane.getAttribute("data-job-view-pane") === view;
            if (show) pane.removeAttribute("hidden");
            else pane.setAttribute("hidden", "");
          });
        };
        el.querySelectorAll("[data-job-view]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const view = btn.getAttribute("data-job-view");
            if (view === "repeating" || view === "once") {
              setJobListView(view);
            }
          });
        });
        setJobListView(jobListView);
        document.getElementById("jobs-open-histories")?.addEventListener("click", () => {
          schedulesTab = "histories";
          void showView("schedulesChat");
        });

        /** @type {{ proposalId: string, whenText: string, resolvedLocal: string, kind: string, message?: string } | null} */
        let previewProposal = null;
        /** @type {"notify" | "workflow" | "tool" | "agentTurn"} */
        let jobMode = "notify";
        const setJobBanner = (html) => {
          const box = document.getElementById("job-banner");
          if (box) box.innerHTML = html || "";
        };
        const setMode = (mode) => {
          jobMode = mode;
          el.querySelectorAll("[data-job-mode]").forEach((btn) => {
            btn.classList.toggle("is-active", btn.getAttribute("data-job-mode") === mode);
          });
          el.querySelectorAll("[data-job-pane]").forEach((pane) => {
            const show = pane.getAttribute("data-job-pane") === mode;
            if (show) pane.removeAttribute("hidden");
            else pane.setAttribute("hidden", "");
          });
        };
        el.querySelectorAll("[data-job-mode]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const mode = btn.getAttribute("data-job-mode");
            if (
              mode === "notify" ||
              mode === "workflow" ||
              mode === "tool" ||
              mode === "agentTurn"
            ) {
              setMode(mode);
            }
          });
        });
        const argFieldLabel = (key) => {
          const k = `jobs.arg.${key}`;
          const labeled = t(k);
          return labeled === k ? key : labeled;
        };
        const argFieldHint = (key) => {
          const k = `jobs.argHint.${key}`;
          const hint = t(k);
          return hint === k ? "" : hint;
        };
        const domainFromObjectId = (objectId) => {
          // homeassistant:light.living_room → light
          const colon = objectId.indexOf(":");
          const entity = colon >= 0 ? objectId.slice(colon + 1) : objectId;
          const dot = entity.indexOf(".");
          if (dot <= 0) return "";
          return entity.slice(0, dot);
        };
        const optionsHtml = (values, selected, placeholder) => {
          const opts = [
            `<option value="">${escapeHtml(placeholder)}</option>`,
            ...values.map(
              (v) =>
                `<option value="${escapeHtml(v)}"${v === selected ? " selected" : ""}>${escapeHtml(v)}</option>`,
            ),
          ];
          if (selected && !values.includes(selected)) {
            opts.push(
              `<option value="${escapeHtml(selected)}" selected>${escapeHtml(selected)}</option>`,
            );
          }
          return opts.join("");
        };
        const pickPlaceholder = (key) => {
          if (key === "objectId") return t("jobs.argPickObject");
          if (key === "domain") return t("jobs.argPickDomain");
          if (key === "service") return t("jobs.argPickService");
          return t("jobs.argPickValue");
        };
        /**
         * Known multi-value args → dropdown. Sources (in order):
         * bound objects for objectId; catalogue argChoiceGroups[parent]; catalogue argChoices.
         * @param {any} row
         * @param {string} key
         * @param {Record<string, string>} parentValues
         * @returns {string[] | null}
         */
        const knownChoicesForArg = (row, key, parentValues) => {
          if (key === "objectId") {
            const ids = boundObjects.map((s) => `${s.channel}:${s.sourceId}`);
            return ids.length ? ids : null;
          }
          const dependsOn =
            (row.argChoiceDependsOn && row.argChoiceDependsOn[key]) ||
            (row.argChoiceGroups && row.argChoiceGroups[key] ? "domain" : undefined);
          const groups = row.argChoiceGroups && row.argChoiceGroups[key];
          if (groups && typeof groups === "object") {
            const parentKey = dependsOn || "domain";
            const parentVal = parentValues[parentKey] || "";
            if (parentVal && Array.isArray(groups[parentVal]) && groups[parentVal].length) {
              return groups[parentVal].map(String);
            }
            const flat = [...new Set(Object.values(groups).flatMap((v) => (Array.isArray(v) ? v : [])))].map(
              String,
            );
            return flat.length ? flat : null;
          }
          const choices = row.argChoices && row.argChoices[key];
          if (Array.isArray(choices) && choices.length > 0) return choices.map(String);
          return null;
        };
        const refillDependentSelects = (row) => {
          const argsHost = document.getElementById("job-tool-args");
          if (!argsHost || !row) return;
          /** @type {Record<string, string>} */
          const parents = {};
          argsHost.querySelectorAll("[data-job-arg]").forEach((el) => {
            const k = el.getAttribute("data-job-arg");
            if (!k) return;
            if (el instanceof HTMLSelectElement || el instanceof HTMLInputElement) {
              parents[k] = String(el.value || "").trim();
            }
          });
          argsHost.querySelectorAll("select[data-job-arg][data-job-depends]").forEach((el) => {
            if (!(el instanceof HTMLSelectElement)) return;
            const key = el.getAttribute("data-job-arg") || "";
            const list = knownChoicesForArg(row, key, parents) || [];
            const prev = el.value;
            el.innerHTML = optionsHtml(list, list.includes(prev) ? prev : list[0] || "", pickPlaceholder(key));
          });
        };
        const wireArgChoiceSync = (row) => {
          const argsHost = document.getElementById("job-tool-args");
          if (!argsHost || !row) return;
          const objEl = argsHost.querySelector('[data-job-arg="objectId"]');
          const domainEl = /** @type {HTMLSelectElement | null} */ (
            argsHost.querySelector('[data-job-arg="domain"]')
          );
          const syncDomainFromObject = () => {
            if (!domainEl) return;
            const oid =
              objEl instanceof HTMLSelectElement || objEl instanceof HTMLInputElement
                ? String(objEl.value || "").trim()
                : "";
            if (!oid) return;
            const inferred = domainFromObjectId(oid);
            if (!inferred) return;
            if (![...domainEl.options].some((o) => o.value === inferred)) {
              domainEl.appendChild(new Option(inferred, inferred, true, true));
            } else {
              domainEl.value = inferred;
            }
            refillDependentSelects(row);
          };
          objEl?.addEventListener("change", syncDomainFromObject);
          argsHost.querySelectorAll("select[data-job-arg]").forEach((el) => {
            el.addEventListener("change", () => refillDependentSelects(row));
          });
        };
        const renderToolArgsForm = (toolName) => {
          const summaryEl = document.getElementById("job-tool-summary");
          const argsHost = document.getElementById("job-tool-args");
          if (!summaryEl || !argsHost) return;
          const row = toolName ? toolByName.get(toolName) : undefined;
          if (!row) {
            summaryEl.hidden = true;
            summaryEl.textContent = "";
            argsHost.hidden = true;
            argsHost.innerHTML = "";
            return;
          }
          summaryEl.hidden = false;
          summaryEl.textContent = row.summary || "";
          const sample =
            row.sampleArgs && typeof row.sampleArgs === "object" && !Array.isArray(row.sampleArgs)
              ? row.sampleArgs
              : {};
          const keys = Object.keys(sample);
          if (!keys.length) {
            argsHost.hidden = false;
            argsHost.innerHTML = `<p class="muted job-tool-args-empty">${escapeHtml(t("jobs.toolArgsNone"))}</p>`;
            return;
          }
          const n = keys.length;
          const countHint =
            n > 1
              ? t("jobs.toolArgsMulti", { count: String(n) })
              : t("jobs.toolArgsHint");
          /** @type {Record<string, string>} */
          const parentSeed = {};
          for (const [k, v] of Object.entries(sample)) {
            if (typeof v === "string") parentSeed[k] = v;
          }
          argsHost.hidden = false;
          argsHost.innerHTML = `<p class="muted job-tool-args-hint">${escapeHtml(countHint)}</p>${keys
            .map((key, idx) => {
              const sampleVal = sample[key];
              const asText =
                sampleVal === null || sampleVal === undefined
                  ? ""
                  : typeof sampleVal === "string"
                    ? sampleVal
                    : JSON.stringify(sampleVal);
              const hint = argFieldHint(key);
              const hintHtml = hint
                ? `<p class="muted job-tool-arg-hint">${escapeHtml(hint)}</p>`
                : "";
              const step =
                n > 1
                  ? `<span class="job-tool-arg-step">${escapeHtml(t("jobs.argStep", { n: String(idx + 1), total: String(n) }))}</span>`
                  : "";
              const choices = knownChoicesForArg(row, key, parentSeed);
              const dependsOn =
                (row.argChoiceDependsOn && row.argChoiceDependsOn[key]) ||
                (row.argChoiceGroups && row.argChoiceGroups[key] ? "domain" : "");
              let control;
              if (choices && choices.length) {
                const selected = choices.includes(asText) ? asText : choices[0] || "";
                const depAttr = dependsOn ? ` data-job-depends="${escapeHtml(dependsOn)}"` : "";
                if (key === "objectId") {
                  control = `<select data-job-arg="${escapeHtml(key)}"${depAttr}>
                      <option value="">${escapeHtml(t("jobs.argPickObject"))}</option>
                      ${objectIdOptions}
                    </select>`;
                } else {
                  control = `<select data-job-arg="${escapeHtml(key)}"${depAttr}>${optionsHtml(choices, selected, pickPlaceholder(key))}</select>`;
                }
              } else if (key === "objectId") {
                control = `<input data-job-arg="${escapeHtml(key)}" type="text" value="" placeholder="${escapeHtml(asText || "homeassistant:light.living_room")}" />
                  <p class="muted job-tool-arg-hint">${escapeHtml(t("jobs.argNoBoundObjects"))}</p>`;
              } else {
                const isMultiline =
                  typeof sampleVal === "string" && (sampleVal.includes("\n") || asText.length > 80);
                control = isMultiline
                  ? `<textarea data-job-arg="${escapeHtml(key)}" rows="3" spellcheck="false" placeholder="${escapeHtml(asText)}">${escapeHtml(asText)}</textarea>`
                  : `<input data-job-arg="${escapeHtml(key)}" type="text" value="${escapeHtml(asText)}" placeholder="${escapeHtml(asText)}" />`;
              }
              return `<div class="job-tool-arg-field">
                <div class="job-tool-arg-head">${step}<span class="job-tool-arg-label">${escapeHtml(argFieldLabel(key))}</span></div>
                ${hintHtml}
                ${control}
              </div>`;
            })
            .join("")}`;
          wireArgChoiceSync(row);
        };
        const readToolArgsFromForm = () => {
          const argsHost = document.getElementById("job-tool-args");
          /** @type {Record<string, unknown>} */
          const out = {};
          if (!argsHost) return out;
          argsHost.querySelectorAll("[data-job-arg]").forEach((el) => {
            const key = el.getAttribute("data-job-arg");
            if (!key) return;
            const raw =
              el instanceof HTMLTextAreaElement ||
              el instanceof HTMLInputElement ||
              el instanceof HTMLSelectElement
                ? String(el.value || "").trim()
                : "";
            if (!raw) return;
            // Keep numbers/bools/objects if the sample was JSON; otherwise plain string.
            if (
              (raw.startsWith("{") && raw.endsWith("}")) ||
              (raw.startsWith("[") && raw.endsWith("]")) ||
              raw === "true" ||
              raw === "false" ||
              /^-?\d+(\.\d+)?$/.test(raw)
            ) {
              try {
                out[key] = JSON.parse(raw);
                return;
              } catch {
                /* fall through as string */
              }
            }
            out[key] = raw;
          });
          return out;
        };
        document.getElementById("job-tool-name")?.addEventListener("change", (ev) => {
          const sel = /** @type {HTMLSelectElement} */ (ev.currentTarget);
          renderToolArgsForm(sel.value);
        });
        const readWhenText = () =>
          String(
            /** @type {HTMLInputElement | null} */ (document.getElementById("job-when-text"))?.value || "",
          ).trim();
        const showPreview = (p) => {
          const line = document.getElementById("job-resolved");
          if (!line) return;
          line.hidden = false;
          line.textContent = t("jobs.resolvedLine", {
            when: p.resolvedLocal || "",
            kind: p.kind || "",
          });
          const msgEl = /** @type {HTMLInputElement | null} */ (document.getElementById("job-message"));
          if (msgEl && p.message && !msgEl.value.trim()) msgEl.value = p.message;
        };
        const clearPreviewIfStale = () => {
          const whenText = readWhenText();
          if (previewProposal && previewProposal.whenText !== whenText) {
            previewProposal = null;
            const line = document.getElementById("job-resolved");
            if (line) {
              line.hidden = true;
              line.textContent = "";
            }
          }
        };
        document.getElementById("job-when-text")?.addEventListener("input", clearPreviewIfStale);
        document.getElementById("job-preview")?.addEventListener("click", async () => {
          const whenText = readWhenText();
          if (!whenText) {
            setJobBanner(`<p class="le-error">${escapeHtml(t("jobs.whenRequired"))}</p>`);
            return;
          }
          setJobBanner(`<p class="muted">${escapeHtml(t("jobs.previewing"))}</p>`);
          const proposed = await rpc("home.proposeSchedule", {
            accountId: aid,
            text: whenText,
            clientContext: {
              clientNow: new Date().toISOString(),
              timeZone:
                (typeof Intl !== "undefined" &&
                  Intl.DateTimeFormat().resolvedOptions().timeZone) ||
                undefined,
              locale: getLocale() ||
                (typeof navigator !== "undefined" && navigator.language
                  ? navigator.language.split(/[-_]/)[0]
                  : "en"),
            },
          });
          if (proposed.error) {
            previewProposal = null;
            setJobBanner(`<p class="le-error">${escapeHtml(errMsg(proposed))}</p>`);
            return;
          }
          const p = proposed.result || {};
          previewProposal = {
            proposalId: String(p.proposalId || ""),
            whenText,
            resolvedLocal: String(p.resolvedLocal || ""),
            kind: String(p.kind || ""),
            ...(p.message ? { message: String(p.message) } : {}),
          };
          showPreview(previewProposal);
          setJobBanner(`<p class="muted">${escapeHtml(t("jobs.previewOk"))}</p>`);
        });
        document.getElementById("job-create")?.addEventListener("click", async () => {
          const whenText = readWhenText();
          if (!whenText) {
            setJobBanner(`<p class="le-error">${escapeHtml(t("jobs.whenRequired"))}</p>`);
            return;
          }
          /** @type {Record<string, unknown>} */
          let payload;
          let name;
          if (jobMode === "notify") {
            const message = String(
              /** @type {HTMLInputElement | null} */ (document.getElementById("job-message"))?.value || "",
            ).trim();
            payload = { kind: "notify", ...(message ? { message } : {}) };
            name = message.slice(0, 80);
          } else if (jobMode === "workflow") {
            const workflowId = String(
              /** @type {HTMLSelectElement | null} */ (document.getElementById("job-workflow-id"))
                ?.value || "",
            ).trim();
            if (!workflowId) {
              setJobBanner(`<p class="le-error">${escapeHtml(t("jobs.workflowRequired"))}</p>`);
              return;
            }
            payload = { kind: "workflow", workflowId, message: workflowId };
            name = workflowId;
          } else if (jobMode === "agentTurn") {
            const prompt = String(
              /** @type {HTMLTextAreaElement | null} */ (document.getElementById("job-agent-prompt"))
                ?.value || "",
            ).trim();
            if (!prompt) {
              setJobBanner(`<p class="le-error">${escapeHtml(t("jobs.agentPromptRequired"))}</p>`);
              return;
            }
            payload = {
              kind: "agentTurn",
              prompt,
              toolPolicyPreset: "restricted",
              message: prompt.slice(0, 80),
            };
            name = prompt.slice(0, 80);
          } else {
            const toolName = String(
              /** @type {HTMLSelectElement | null} */ (document.getElementById("job-tool-name"))
                ?.value || "",
            ).trim();
            if (!toolName) {
              setJobBanner(`<p class="le-error">${escapeHtml(t("jobs.toolRequired"))}</p>`);
              return;
            }
            const toolArgs = readToolArgsFromForm();
            payload = {
              kind: "tool",
              toolName,
              ...(Object.keys(toolArgs).length ? { toolArgs } : {}),
            };
            name = toolName;
          }
          setJobBanner(`<p class="muted">${escapeHtml(t("jobs.creating"))}</p>`);
          let proposalId =
            previewProposal && previewProposal.whenText === whenText
              ? previewProposal.proposalId
              : "";
          let proposedMessage =
            previewProposal && previewProposal.whenText === whenText
              ? previewProposal.message
              : undefined;
          if (!proposalId) {
            const proposed = await rpc("home.proposeSchedule", {
              accountId: aid,
              text: whenText,
              clientContext: {
                clientNow: new Date().toISOString(),
                timeZone:
                  (typeof Intl !== "undefined" &&
                    Intl.DateTimeFormat().resolvedOptions().timeZone) ||
                  undefined,
                locale: getLocale() ||
                  (typeof navigator !== "undefined" && navigator.language
                    ? navigator.language.split(/[-_]/)[0]
                    : "en"),
              },
            });
            if (proposed.error) {
              setJobBanner(`<p class="le-error">${escapeHtml(errMsg(proposed))}</p>`);
              return;
            }
            const p = proposed.result || {};
            proposalId = String(p.proposalId || "");
            if (typeof p.message === "string") proposedMessage = p.message;
            if (proposalId) {
              previewProposal = {
                proposalId,
                whenText,
                resolvedLocal: String(p.resolvedLocal || ""),
                kind: String(p.kind || ""),
                ...(proposedMessage ? { message: proposedMessage } : {}),
              };
              showPreview(previewProposal);
            }
          }
          if (!proposalId) {
            setJobBanner(`<p class="le-error">${escapeHtml(t("jobs.whenRequired"))}</p>`);
            return;
          }
          if (jobMode === "notify") {
            const message =
              (typeof payload.message === "string" && payload.message) ||
              (typeof proposedMessage === "string" ? proposedMessage : "") ||
              "";
            if (!message.trim()) {
              setJobBanner(`<p class="le-error">${escapeHtml(t("jobs.messageRequired"))}</p>`);
              return;
            }
            payload = { kind: "notify", message: message.trim() };
            name = message.trim().slice(0, 80);
          }
          const ans = await rpc("home.confirmSchedule", {
            accountId: aid,
            proposalId,
            name,
            payload,
          });
          if (ans.error) {
            // Proposal may have been consumed or expired — clear so Create can re-propose.
            previewProposal = null;
            setJobBanner(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
            return;
          }
          schedulesTab = "jobs";
          await showView("schedulesChat");
        });
        el.querySelectorAll(".job-row button[data-act]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const row = btn.closest(".job-row");
            const jobId = row?.getAttribute("data-id");
            if (!jobId) return;
            const act = btn.getAttribute("data-act");
            let ans;
            if (act === "toggle") {
              const enabled = btn.getAttribute("data-en") === "1";
              ans = await rpc("home.updateSchedule", { accountId: aid, jobId, enabled });
            } else if (act === "run") {
              ans = await rpc("home.runSchedule", { accountId: aid, jobId });
            } else if (act === "edit") {
              const curName = row?.getAttribute("data-name") || "";
              const curMessage = row?.getAttribute("data-message") || "";
              const payloadKind = row?.getAttribute("data-payload") || "notify";
              const nextName = window.prompt(t("jobs.editNamePrompt"), curName);
              if (nextName === null) return;
              const patch = { accountId: aid, jobId, name: nextName.trim() || curName };
              if (payloadKind === "notify") {
                const nextMsg = window.prompt(t("jobs.editMessagePrompt"), curMessage);
                if (nextMsg === null) return;
                if (nextMsg.trim()) {
                  patch.payload = { kind: "notify", message: nextMsg.trim() };
                }
              }
              ans = await rpc("home.updateSchedule", patch);
            } else if (act === "remove") {
              // Tauri/WKWebView blocks window.confirm (returns false silently).
              if (
                !(await confirmDialog({
                  title: t("app.remove"),
                  body: t("jobs.confirmRemove"),
                  okLabel: t("app.remove"),
                  danger: true,
                }))
              ) {
                return;
              }
              ans = await rpc("home.removeSchedule", { accountId: aid, jobId });
            } else {
              return;
            }
            if (ans.error) {
              setJobBanner(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
              return;
            }
            if (act === "run") {
              const receipt = ans.result?.receipt;
              const line = receipt
                ? `${receipt.execStatus}${receipt.deliveryStatus ? ` · ${receipt.deliveryStatus}` : ""}`
                : t("jobs.runOk");
              setJobBanner(`<p class="muted">${escapeHtml(line)}</p>`);
            }
            schedulesTab = "jobs";
            await showView("schedulesChat");
          });
        });
        return;
      }
      el.innerHTML = schedulesHubShell(`<p class="muted">${escapeHtml(t("app.unknownView"))}</p>`);
      wireSchedulesHubTabs(el);
      return;
    }

    if (id === "chat" || id === "homeChat" || id === "schedulesChat") {
      const purpose = purposeForView(id);
      const isHome = dedicatedChat(purpose);
      const log = chatLogForPurpose(purpose);
      const emptyKey = emptyKeyForPurpose(purpose);
      const placeholderKey =
        purpose === "home"
          ? "homeChat.placeholder"
          : purpose === "schedules"
            ? "schedulesChat.placeholder"
            : "chat.placeholder";
      if (!aid) {
        const needProfile = `<div class="chat-page">
          <div class="empty">
            <p>${escapeHtml(t("chat.needProfile"))}</p>
            <p class="muted">${escapeHtml(t("chat.needProfileHint"))}</p>
            <button type="button" id="go-accounts">${escapeHtml(t("profile.openProfiles"))}</button>
          </div>
        </div>`;
        el.innerHTML =
          purpose === "schedules" ? schedulesHubShell(needProfile) : needProfile;
        if (purpose === "schedules") wireSchedulesHubTabs(el);
        document.getElementById("go-accounts")?.addEventListener("click", () => showView("accounts"));
        return;
      }
      // Restore / refresh thread from daemon (session id may come from localStorage).
      if (!readChatSessionId(purpose)) {
        const stored = loadStoredChatSessionId(aid, purpose);
        if (stored) writeChatSessionId(purpose, stored);
      }
      const existingSid = readChatSessionId(purpose);
      if (existingSid) {
        const ok = await hydrateChatLogFromTranscript(aid, existingSid, log);
        if (!ok && log.length === 0) {
          // Stale stored id — clear so the next send opens a fresh session.
          writeChatSessionId(purpose, "");
          try {
            localStorage.removeItem(chatSessionStorageKey(aid, purpose));
          } catch {
            /* ignore */
          }
        }
      }
      const approvalsBody = await rpc("home.listApprovals", { accountId: aid }).catch(() => ({
        result: { approvals: [] },
      }));
      chatPendingApprovals = approvalsBody.result?.approvals || [];
      await refreshChatPendingSchedule(readChatSessionId(purpose));
      await refreshChatPendingChoices(readChatSessionId(purpose));
      const bannerKey =
        purpose === "home"
          ? "homeChat.banner"
          : purpose === "schedules"
            ? "schedulesChat.banner"
            : "";
      const banner = bannerKey
        ? `<p class="muted chat-home-banner">${escapeHtml(t(bannerKey))}</p>`
        : "";
      // Schedules is text-only (reminders / standing orders) — no file attachments.
      const allowAttach = purpose !== "schedules";
      if (!allowAttach) setPendingFilesForView(purpose, []);
      const pendingFiles = allowAttach ? pendingFilesForView(purpose) : [];
      stopChatSpeech();
      const voiceTitle = chatVoiceSupported() ? t("chat.voiceHintOs") : chatOsDictationHint();
      const threadTitle = isHome
        ? t(purpose === "schedules" ? "schedulesChat.title" : "homeChat.title")
        : await currentGeneralChatTitle(aid);
      const sessionsOpen = isHome ? true : chatSessionsOpenPreferred();
      const sessionsRail = isHome ? "" : chatSessionsRailHtml();
      const showSchedulesHistories =
        purpose === "schedules" && schedulesTab === "histories";
      const historiesBody = showSchedulesHistories
        ? await schedulesHistoriesPanelHtml(aid)
        : "";
      const attachControls = allowAttach
        ? `${chatAttachChipsHtml(pendingFiles)}
                ${chatDataAssistHtml(pendingFiles, chatLocalSqlReadyCache)}
                <div class="chat-composer-row">
                  <input type="file" id="chat-file" multiple hidden />
                  <button type="button" class="secondary chat-attach-btn" id="chat-attach" title="${escapeHtml(t("chat.attachHint"))}" aria-label="${escapeHtml(t("chat.attach"))}">${chatAttachIconSvg()}</button>
                  <button type="button" class="secondary chat-voice-btn" id="chat-voice" title="${escapeHtml(voiceTitle)}" aria-label="${escapeHtml(t("chat.voice"))}" aria-pressed="false">${chatMicIconSvg()}</button>
                  <input name="text" id="chat-input" placeholder="${escapeHtml(t(placeholderKey))}" autocomplete="off" />
                  <button type="submit" id="chat-send">${escapeHtml(t("app.send"))}</button>
                </div>`
        : `<div class="chat-composer-row">
                  <button type="button" class="secondary chat-voice-btn" id="chat-voice" title="${escapeHtml(voiceTitle)}" aria-label="${escapeHtml(t("chat.voice"))}" aria-pressed="false">${chatMicIconSvg()}</button>
                  <input name="text" id="chat-input" placeholder="${escapeHtml(t(placeholderKey))}" autocomplete="off" />
                  <button type="submit" id="chat-send">${escapeHtml(t("app.send"))}</button>
                </div>`;
      // Hub already has Schedules h2 + tabs — skip duplicate chrome title on Chat/Histories.
      const schedulesChrome =
        purpose === "schedules" ? "" : chatChromeHtml(isHome, threadTitle, !sessionsOpen);
      const chatBodyHtml = `<div class="chat-page${isHome ? "" : ` chat-page-split${sessionsOpen ? "" : " is-sessions-collapsed"}`}">
        ${sessionsRail}
        <div class="chat-main">
          ${schedulesChrome}
          ${showSchedulesHistories ? "" : banner}
          ${
            showSchedulesHistories
              ? `<div class="schedules-histories-wrap" id="schedules-histories">${historiesBody}</div>`
              : `<div class="chat-layout${chatDocPane ? " has-doc-pane" : ""}">
            <div class="chat-thread-col">
              <div class="chat-log" id="chat-log">${chatThreadHtml(log, chatPendingApprovals, emptyKey)}</div>
              <form id="chat-form" class="chat-composer">
                <div class="chat-composer-main">
                  ${chatRouteChipHtml()}
                  ${attachControls}
                </div>
              </form>
            </div>
            <aside class="chat-doc-pane" id="chat-doc-pane" ${chatDocPane ? "" : "hidden"} aria-label="${escapeHtml(t("chat.docPane"))}">
              <div class="chat-doc-pane-head">
                <div class="chat-doc-pane-titles">
                  <h2 class="chat-doc-pane-title" data-doc-title></h2>
                  <p class="muted chat-doc-pane-path" data-doc-path></p>
                </div>
                <div class="chat-doc-pane-actions">
                  <button type="button" class="ghost" data-doc-copy hidden>${escapeHtml(t("artifacts.copy"))}</button>
                  <button type="button" class="ghost" data-doc-download hidden>${escapeHtml(t("artifacts.download"))}</button>
                  <button type="button" class="ghost" data-doc-promote hidden>${escapeHtml(t("chat.promoteKnowledge"))}</button>
                  <button type="button" class="secondary" data-doc-close>${escapeHtml(t("artifacts.close"))}</button>
                </div>
              </div>
              <div class="muted chat-doc-pane-nudge" data-doc-lo-nudge hidden></div>
              <div class="chat-doc-pane-body" data-doc-body>
                <p class="muted">${escapeHtml(t("artifacts.loading"))}</p>
              </div>
            </aside>
          </div>`
          }
        </div>
      </div>`;
      el.innerHTML =
        purpose === "schedules" ? schedulesHubShell(chatBodyHtml) : chatBodyHtml;
      if (purpose === "schedules") wireSchedulesHubTabs(el);
      if (showSchedulesHistories) {
        return;
      }
      void seedChatRouteChip(aid).then(() => patchChatUsingChip());
      if (!isHome) {
        bindChatSessionsRail(aid);
        void (async () => {
          if (!chatSessionsShowArchived) {
            await pruneEmptyGeneralSessions(aid).catch(() => undefined);
          }
          await refreshChatSessionsRail(aid);
        })();
        document.getElementById("chat-sessions-collapse")?.addEventListener("click", () => {
          applyChatSessionsCollapsed(true);
          const openBtnHtml = `<button type="button" class="chat-sessions-open" id="chat-sessions-open" title="${escapeHtml(t("chat.showSessions"))}" aria-label="${escapeHtml(t("chat.showSessions"))}">${chatPanelIconSvg(15)}</button>`;
          const left = document.querySelector(".chat-chrome-left");
          if (left && !document.getElementById("chat-sessions-open")) {
            left.insertAdjacentHTML("afterbegin", openBtnHtml);
            document.getElementById("chat-sessions-open")?.addEventListener("click", () => {
              applyChatSessionsCollapsed(false);
              document.getElementById("chat-sessions-open")?.remove();
              void refreshChatSessionsRail(aid);
            });
          }
        });
        document.getElementById("chat-sessions-open")?.addEventListener("click", () => {
          applyChatSessionsCollapsed(false);
          document.getElementById("chat-sessions-open")?.remove();
          void refreshChatSessionsRail(aid);
        });
        document.getElementById("chat-sessions-archived")?.addEventListener("click", () => {
          chatSessionsShowArchived = true;
          void showView("chat");
        });
        document.getElementById("chat-sessions-back")?.addEventListener("click", () => {
          chatSessionsShowArchived = false;
          void showView("chat");
        });
      }
      const logEl = document.getElementById("chat-log");
      if (logEl) {
        if (chatPendingApprovals.length) {
          bindApprovalActions(logEl, chatPendingApprovals, () => showView(id));
        }
        if (chatPendingSchedule) {
          bindScheduleCardActions(logEl, () => showView(id));
        }
        if (chatPendingChoices.length) {
          bindChoiceCardActions(logEl, () => showView(id));
          scrollChoiceCardIntoView(logEl);
        }
        scrollChatLogToEnd(logEl);
        logEl.addEventListener("click", async (ev) => {
          const raw = /** @type {EventTarget | null} */ (ev.target);
          const el = raw instanceof Element ? raw : raw?.parentElement;
          const promoteBtn = el?.closest?.("[data-promote-path]");
          if (promoteBtn) {
            ev.preventDefault();
            ev.stopPropagation();
            const path = promoteBtn.getAttribute("data-promote-path");
            if (!path || !aid) return;
            const ans = await rpc("home.promoteKnowledgeFile", {
              accountId: aid,
              sourcePath: path,
            });
            if (ans.error) {
              showToast(errMsg(ans) || t("chat.promoteFailed"), "err");
            } else {
              const kp = String(ans.result?.knowledgePath || "knowledge/");
              showToast(t("chat.promotedKnowledge", { path: kp }), "ok");
            }
            return;
          }
          const artBtn = el?.closest?.("[data-artifact-path]");
          if (artBtn) {
            ev.preventDefault();
            ev.stopPropagation();
            const path = artBtn.getAttribute("data-artifact-path");
            if (!path || !aid) return;
            await openArtifactViewer({ accountId: aid, path });
            return;
          }
          // Design §9.5d — markdown sandbox/workspace href → mesh open (no public URL).
          const mdLink = el?.closest?.("a[href]");
          if (mdLink && mdLink.closest?.(".chat-md")) {
            const href = mdLink.getAttribute("href") || "";
            const sandbox = parseSandboxArtifactHref(href);
            if (sandbox) {
              ev.preventDefault();
              ev.stopPropagation();
              if (!aid) return;
              await openArtifactViewer({ accountId: aid, path: sandbox });
              return;
            }
          }
          const copyBtn = el?.closest?.("[data-copy-msg]");
          if (copyBtn) {
            ev.preventDefault();
            ev.stopPropagation();
            const bubble = copyBtn.closest(".bubble");
            const body = bubble?.querySelector(".bubble-body");
            let text = "";
            const threadLog = chatLogForPurpose(purpose);
            const mid = bubble?.getAttribute("data-message-id");
            if (mid) {
              const row = threadLog.find((x) => x.messageId === mid);
              if (row) text = displayChatText(row.text || "");
            }
            if (!text && body) text = body.innerText || body.textContent || "";
            text = String(text || "").trim();
            if (!text) return;
            try {
              await navigator.clipboard.writeText(text);
              copyBtn.classList.add("is-copied");
              showToast(t("chat.copied"), "ok");
              setTimeout(() => copyBtn.classList.remove("is-copied"), 1200);
            } catch (err) {
              showToast(String(err?.message || err), "err");
            }
            return;
          }
          const btn = el?.closest?.("[data-del-msg]");
          if (!btn) return;
          ev.preventDefault();
          ev.stopPropagation();
          const bubble = btn.closest(".bubble[data-message-id]");
          const messageId = bubble?.getAttribute("data-message-id");
          if (!messageId || !aid) return;
          try {
            await deleteChatMessage(aid, purpose, messageId);
            refreshOpenChatView();
            showToast(t("chat.deleteMessageDone"), "ok");
          } catch (err) {
            showToast(String(err?.message || err), "err");
          }
        });
      }
      // Restore Chat document pane after full chat re-render.
      if (chatDocPane?.accountId === aid && chatDocPane.path) {
        void fillChatDocPane(chatDocPane);
      } else {
        bindChatDocPaneChrome();
      }
      document.getElementById("chat-new")?.addEventListener("click", async () => {
        if (!aid || isHome) return;
        try {
          const started = await startNewGeneralChat(aid);
          if (started === null) return;
          await showView("chat");
        } catch (err) {
          showToast(String(err?.message || err), "err");
        }
      });
      const runRenameCurrent = async () => {
        if (!aid || isHome) return;
        // No session yet (named New chat before first send) — edit the pending title.
        if (!chatSessionId) {
          const fields = await promptForm({
            title: t("chat.renameAction"),
            fields: [
              {
                name: "title",
                label: t("chat.renamePrompt"),
                value: pendingNewChatTitle,
                placeholder: t("chat.newNamePlaceholder"),
              },
            ],
            okLabel: t("chat.renameAction"),
            cancelLabel: t("workflows.cancel"),
          });
          if (!fields) return;
          pendingNewChatTitle = String(fields.title || "").trim().slice(0, 120);
          const titleEl = document.getElementById("chat-rename");
          if (titleEl) {
            titleEl.textContent = pendingNewChatTitle || t("chat.new");
          }
          return;
        }
        const cur = await currentGeneralChatTitle(aid);
        const title = await promptRenameGeneralChat(aid, chatSessionId, cur);
        if (!title) return;
        const titleEl = document.getElementById("chat-rename");
        if (titleEl) titleEl.textContent = title;
        void refreshChatSessionsRail(aid);
      };
      document.getElementById("chat-rename")?.addEventListener("click", () => {
        void runRenameCurrent();
      });
      document.getElementById("chat-rename-icon")?.addEventListener("click", () => {
        void runRenameCurrent();
      });
      const trashBtn = document.getElementById("chat-trash");
      const trashMenu = document.getElementById("chat-trash-menu");
      const setTrashMenuOpen = (open) => {
        if (!trashMenu || !trashBtn) return;
        trashMenu.hidden = !open;
        trashBtn.setAttribute("aria-expanded", open ? "true" : "false");
      };
      trashBtn?.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (!trashMenu) return;
        setTrashMenuOpen(trashMenu.hidden);
      });
      trashMenu?.querySelectorAll("[data-trash-action]").forEach((btn) => {
        btn.addEventListener("click", async (ev) => {
          ev.stopPropagation();
          const action = btn.getAttribute("data-trash-action");
          if (!aid || !action) return;
          if (action === "rename") {
            setTrashMenuOpen(false);
            await runRenameCurrent();
            return;
          }
          if (action === "save-workflow") {
            setTrashMenuOpen(false);
            if (isHome) return;
            const sid = readChatSessionId(purpose);
            const last = sid ? chatLastFinishedTurnBySession.get(sid) : undefined;
            if (!last?.turnId) {
              showToast(t("chat.saveWorkflowTurnNone"), "err");
              return;
            }
            const confirmed = await saveWorkflowFromTurnDialog();
            if (!confirmed.ok) return;
            const ans = await rpc("home.putWorkflowFromTurn", {
              accountId: aid,
              turnId: last.turnId,
              ...(sid ? { sessionId: sid } : {}),
              ...(confirmed.suggestKeyword ? { suggestKeyword: true } : {}),
            });
            if (ans.error) {
              showToast(errMsg(ans), "err");
              return;
            }
            const wid = ans.result?.id;
            if (wid) {
              showWorkflowSavedToast(
                t("chat.saveWorkflowTurnDone", { id: String(wid) }),
                String(wid),
              );
            } else {
              showToast(t("chat.saveWorkflowTurnDone", { id: "workflow" }), "ok");
            }
            return;
          }
          setTrashMenuOpen(false);
          try {
            if (action === "empty") {
              if (
                !(await confirmDialog({
                  title: t("chat.emptyAction"),
                  body: t("chat.emptyConfirm"),
                  okLabel: t("chat.emptyAction"),
                  danger: true,
                }))
              ) {
                return;
              }
              await clearCurrentChatTranscript(aid, purpose);
              refreshOpenChatView();
              showToast(t("chat.emptyDone"), "ok");
            } else if (action === "archive") {
              if (isHome) return;
              if (
                !(await confirmDialog({
                  title: t("chat.archiveAction"),
                  body: t("chat.archiveConfirm"),
                  okLabel: t("chat.archiveAction"),
                }))
              ) {
                return;
              }
              await archiveCurrentChat(aid, purpose);
              await startNewGeneralChat(aid, { askName: false });
              await showView("chat");
              showToast(t("chat.archiveDone"), "ok");
            } else if (action === "remove") {
              if (
                !(await confirmDialog({
                  title: t("chat.removeAction"),
                  body: t("chat.removeConfirm"),
                  okLabel: t("chat.removeAction"),
                  danger: true,
                }))
              ) {
                return;
              }
              await removeCurrentChat(aid, purpose);
              if (!isHome) await startNewGeneralChat(aid, { askName: false });
              await showView(id);
              showToast(t("chat.removeDone"), "ok");
            }
          } catch (err) {
            showToast(String(err?.message || err), "err");
          }
        });
      });
      if (!document.documentElement.dataset.chatTrashOutsideBound) {
        document.documentElement.dataset.chatTrashOutsideBound = "1";
        document.addEventListener("mousedown", (ev) => {
          const target = ev.target;
          if (!(target instanceof Element)) return;
          if (target.closest(".chat-trash-wrap")) return;
          const menu = document.getElementById("chat-trash-menu");
          const btn = document.getElementById("chat-trash");
          if (menu && !menu.hidden) {
            menu.hidden = true;
            btn?.setAttribute("aria-expanded", "false");
          }
        });
      }
      const form = document.getElementById("chat-form");
      const sendBtn = document.getElementById("chat-send");
      const fileInput = document.getElementById("chat-file");
      document.getElementById("chat-voice")?.addEventListener("click", () => {
        toggleChatSpeech(/** @type {HTMLInputElement | null} */ (document.getElementById("chat-input")));
      });
      const seedComposerText = (text) => {
        const input = /** @type {HTMLInputElement | null} */ (document.getElementById("chat-input"));
        if (!input) return;
        input.value = text;
        input.focus();
        try {
          input.setSelectionRange(text.length, text.length);
        } catch {
          /* ignore */
        }
      };
      const wireDataAssist = () => {
        document.querySelectorAll("[data-data-assist]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const act = btn.getAttribute("data-data-assist");
            if (act === "clean") {
              seedComposerText(t("chat.dataAssistCleanSeed"));
              return;
            }
            if (act === "ask") {
              seedComposerText(t("chat.dataAssistAskSeed"));
              return;
            }
            if (act === "join") {
              seedComposerText(t("chat.dataAssistJoinSeed"));
              return;
            }
            if (act === "install-sql") {
              systemTab = "files";
              await showView("system");
              showToast(t("workflows.howtoSqlNeedDuckdb"), "ok");
            }
          });
        });
      };
      const refreshAttachUi = async () => {
        const list = document.getElementById("chat-attach-list");
        const assist = document.getElementById("chat-data-assist");
        const wrap = document.querySelector(".chat-composer-main");
        const files = pendingFilesForView(purpose);
        const html = chatAttachChipsHtml(files);
        if (list) {
          if (html) list.outerHTML = html;
          else list.remove();
        } else if (html && wrap) {
          wrap.insertAdjacentHTML("afterbegin", html);
        }
        const sqlReady = files.some((f) => isChatDataSpreadsheetName(f.name || ""))
          ? await refreshChatLocalSqlReady()
          : chatLocalSqlReadyCache;
        const assistHtml = chatDataAssistHtml(files, sqlReady);
        if (assist) {
          if (assistHtml) assist.outerHTML = assistHtml;
          else assist.remove();
        } else if (assistHtml && wrap) {
          const chips = document.getElementById("chat-attach-list");
          if (chips) chips.insertAdjacentHTML("afterend", assistHtml);
          else wrap.insertAdjacentHTML("afterbegin", assistHtml);
        }
        document.querySelectorAll("[data-attach-remove]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const rid = btn.getAttribute("data-attach-remove");
            setPendingFilesForView(
              purpose,
              pendingFilesForView(purpose).filter((f) => f.id !== rid),
            );
            void refreshAttachUi();
          });
        });
        wireDataAssist();
      };
      document.getElementById("chat-attach")?.addEventListener("click", () => fileInput?.click());
      fileInput?.addEventListener("change", () => {
        const picked = Array.from(fileInput.files || []);
        fileInput.value = "";
        if (!picked.length) return;
        let next = [...pendingFilesForView(purpose)];
        let added = 0;
        for (const file of picked) {
          if (next.length >= CHAT_ATTACH_MAX_FILES) {
            showToast(t("chat.attachTooMany", { n: String(CHAT_ATTACH_MAX_FILES) }), "err");
            break;
          }
          if (file.size > CHAT_ATTACH_MAX_BYTES) {
            showToast(
              t("chat.attachTooLarge", {
                name: file.name,
                max: formatAttachSize(CHAT_ATTACH_MAX_BYTES),
              }),
              "err",
            );
            continue;
          }
          next.push({
            id: `f-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            file,
            name: file.name,
            mimeType: file.type || "application/octet-stream",
            size: file.size,
          });
          added += 1;
        }
        setPendingFilesForView(purpose, next);
        void refreshAttachUi();
        if (added > 0) {
          showToast(
            t("chat.attachAdded", {
              n: String(added),
              max: String(CHAT_ATTACH_MAX_FILES),
              size: formatAttachSize(CHAT_ATTACH_MAX_BYTES),
            }),
            "ok",
          );
        }
      });
      void refreshAttachUi();
      form?.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        stopChatSpeech();
        const input = document.getElementById("chat-input");
        const text = String(new FormData(ev.target).get("text") || "").trim();
        const localFiles = [...pendingFilesForView(purpose)];
        if (!text && localFiles.length === 0) {
          showToast(t("chat.needTextOrAttach"), "err");
          return;
        }
        if (!sock || sock.readyState !== WebSocket.OPEN) {
          showToast(t("chat.notConnected"), "err");
          return;
        }
        if (sendBtn?.disabled) return;
        if (sendBtn) sendBtn.disabled = true;
        // Optimistic bubble immediately — composer stays usable; reply is event-driven.
        chatTranscriptEpoch += 1;
        const optimisticMedia = localFiles.map((item) => ({
          kind: "file",
          fileName: item.name,
          ...(item.mimeType ? { mimeType: item.mimeType } : {}),
          bytes: item.size,
        }));
        clearThinkingPlaceholders(log);
        log.push({
          role: "user",
          text: text || t("chat.attachedOnly"),
          ...(optimisticMedia.length ? { media: optimisticMedia } : {}),
        });
        log.push({ role: "system", text: t("chat.thinking") });
        if (input) input.value = "";
        setPendingFilesForView(purpose, []);
        void refreshAttachUi();
        renderChatLogDom(log, emptyKey);
        /** @type {Array<{ kind: string, uri: string, fileName?: string, mimeType?: string, bytes?: number }>} */
        let media = [];
        /** @type {string} */
        let sessionIdForTurn = "";
        /** Session kept busy across supersede upload (cancel → send). */
        let busyHoldSid = "";
        try {
          // Follow-up send while a turn streams: cancel the prior turn first.
          // Keep busy through upload/send so archive/clear cannot race mid-supersede.
          const prevSid = readChatSessionId(purpose);
          if (prevSid && chatSessionBusy(prevSid)) {
            let prevTurn = "";
            for (let i = log.length - 1; i >= 0; i--) {
              if (log[i].turnId) {
                prevTurn = String(log[i].turnId);
                break;
              }
            }
            if (prevTurn) {
              markChatTurnStale(prevTurn);
              await rpc("home.cancelTurn", { turnId: prevTurn }).catch(() => null);
            }
            chatExpectedTurnBySession.delete(prevSid);
            busyHoldSid = prevSid;
            // Do not clear chatTurnsInFlight here — mark true again after ensureChatSession.
          }
          for (const item of localFiles) {
            const contentBase64 = await fileToBase64(item.file);
            const up = await rpc(
              "home.uploadChatMedia",
              {
                accountId: aid,
                fileName: item.name,
                contentBase64,
                mimeType: item.mimeType,
              },
              { timeoutMs: 60_000 },
            );
            if (up.error) throw new Error(errMsg(up) || t("chat.attachUploadFailed"));
            media.push({
              kind: up.result.kind,
              uri: up.result.uri,
              fileName: up.result.fileName || item.name,
              ...(up.result.mimeType ? { mimeType: up.result.mimeType } : {}),
              ...(typeof up.result.bytes === "number" ? { bytes: up.result.bytes } : {}),
            });
          }
          if (media.length) {
            for (let i = log.length - 1; i >= 0; i--) {
              if (log[i].role === "user") {
                log[i].media = media;
                break;
              }
            }
            if (activeView === id) renderChatLogDom(log, emptyKey);
          }
          const sessionId = await ensureChatSession(aid, purpose);
          sessionIdForTurn = sessionId;
          markChatTurnInFlight(sessionId, true);
          busyHoldSid = "";
          /** Design §7.4 / 2026-10-19m — browser local now/TZ/locale (no GPS). */
          const clientContext = {
            clientNow: new Date().toISOString(),
            timeZone:
              (typeof Intl !== "undefined" &&
                Intl.DateTimeFormat().resolvedOptions().timeZone) ||
              undefined,
            locale: getLocale() ||
              (typeof navigator !== "undefined" && navigator.language
                ? navigator.language.split(/[-_]/)[0]
                : "en"),
          };
          const sent = await rpc(
            "home.sendMessage",
            {
              accountId: aid,
              sessionId,
              text: text || "",
              ...(media.length ? { media } : {}),
              clientContext,
            },
            { timeoutMs: 60_000 },
          );
          if (sent.error) {
            markChatTurnInFlight(sessionId, false);
            clearThinkingPlaceholders(log);
            removeFailedOptimisticUser(log);
            log.push({ role: "system", text: errMsg(sent) });
            showToast(errMsg(sent) || t("chat.sendFailed"), "err");
            renderChatLogDom(log, emptyKey);
            return;
          }
          const turnId =
            sent.result && typeof sent.result.turnId === "string" ? sent.result.turnId : "";
          if (turnId) {
            chatExpectedTurnBySession.set(sessionId, turnId);
            for (let i = log.length - 1; i >= 0; i--) {
              if (log[i].role === "user" && !log[i].turnId) {
                log[i].turnId = turnId;
                break;
              }
            }
          }
          // Do NOT hydrate yet — user line is written in the background turn;
          // a premature getTranscript would wipe the optimistic bubble.
          // home:turn-delta / home:turn-finished own the reply (async, non-blocking).
          const thinking = t("chat.thinking");
          if (!log.some((m) => m.role === "system" && m.text === thinking)) {
            log.push({ role: "system", text: thinking });
          }
          if (activeView === id) renderChatLogDom(log, emptyKey);
          if (!isHome && activeView === "chat") {
            void refreshChatSessionsRail(aid);
            const titleEl = document.querySelector(".chat-chrome-title");
            if (titleEl) {
              void currentGeneralChatTitle(aid).then((title) => {
                if (titleEl.isConnected) titleEl.textContent = title;
              });
            }
          }
        } catch (e) {
          if (sessionIdForTurn) markChatTurnInFlight(sessionIdForTurn, false);
          else if (busyHoldSid) markChatTurnInFlight(busyHoldSid, false);
          clearThinkingPlaceholders(log);
          removeFailedOptimisticUser(log);
          const msg = e instanceof Error ? e.message : String(e);
          log.push({ role: "system", text: msg });
          showToast(
            /not connected/i.test(msg) ? t("chat.notConnected") : msg,
            "err",
          );
          renderChatLogDom(log, emptyKey);
        } finally {
          // Do not clear chatTurnsInFlight here — home:turn-finished owns the busy flag.
          // Composer stays interactive while the reply streams.
          if (sendBtn) sendBtn.disabled = false;
          if (input) input.focus();
        }
      });
      return;
    }

    if (id === "connections") {
      const tab = (tabId, labelKey) =>
        `<button type="button" role="tab" class="page-tab${connectionsTab === tabId ? " active" : ""}" data-connections-tab="${tabId}" aria-selected="${
          connectionsTab === tabId ? "true" : "false"
        }">${escapeHtml(t(labelKey))}</button>`;
      const tabsHtml = `<div class="page-tabs" role="tablist">
        ${tab("pairing", "nav.pairing")}
        ${tab("homeassistant", "nav.homeAssistant")}
        ${tab("mqtt", "nav.mqtt")}
        ${tab("channels", "nav.channels")}
        ${tab("websearch", "nav.webSearch")}
        ${tab("websessions", "nav.webSessions")}
        ${tab("browser", "nav.browserControl")}
      </div>`;
      const shell = (panel) =>
        `<h2>${escapeHtml(t("nav.connections"))}</h2>${tabsHtml}<div class="page-tab-panel">${panel}</div>`;
      const wireTabs = () => {
        el.querySelectorAll("[data-connections-tab]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const next = btn.getAttribute("data-connections-tab");
            if (
              next !== "pairing" &&
              next !== "channels" &&
              next !== "homeassistant" &&
              next !== "mqtt" &&
              next !== "websearch" &&
              next !== "websessions" &&
              next !== "browser"
            ) {
              return;
            }
            if (next === connectionsTab) return;
            connectionsTab = next;
            await showView("connections");
          });
        });
      };

      if (connectionsTab === "pairing") {

        // Mesh-first family invite: choose profile → QR/hostname/SSH → phones list.
        // Precedent: ../EnvoyCoder PairingSection + Design §2.3 EnvoyMesh join channels.
        if (!inviteAccountId || !accounts.some((a) => a.accountId === inviteAccountId)) {
          inviteAccountId = aid || accounts[0]?.accountId || "";
        }
        const [body, health, mesh] = await Promise.all([
          rpc("home.listPairedDevices"),
          rpc("home.health").catch(() => null),
          rpc("home.meshStatus").catch(() => null),
        ]);
        const devices = body.result?.devices || [];
        const wsPort = health?.result?.wsPort ?? health?.wsPort;
        const meshKind = mesh?.result?.mesh?.kind ?? mesh?.result?.kind;
        const meshHosting = meshKind === "hosting";
        const lanHintAddress = wsPort != null ? `192.168.x.x:${wsPort}` : undefined;
        const daemonLoopback =
          wsPort != null ? `127.0.0.1:${wsPort}` : undefined;
        const inviteOptions = profileOptionsHtml(inviteAccountId, accounts);

        const deviceRows = devices
          .map((d) => {
            const state = d.revoked
              ? "revoked"
              : d.lastSeenAt
                ? "active"
                : "unused";
            const stateLabel =
              state === "revoked"
                ? t("pairing.stateRevoked")
                : state === "active"
                  ? t("pairing.stateActive")
                  : t("pairing.stateUnused");
            const boundId = (d.accountIds || [])[0] || "";
            const assign =
              d.revoked || accounts.length === 0
                ? ""
                : `<label class="pairing-assign">
                    <span class="muted">${escapeHtml(t("pairing.assignProfile"))}</span>
                    <select data-assign="${escapeHtml(d.deviceId)}" aria-label="${escapeHtml(t("pairing.assignProfile"))}">
                      <option value="">${escapeHtml(t("app.none"))}</option>
                      ${profileOptionsHtml(boundId, accounts)}
                    </select>
                  </label>`;
            const action = d.revoked
              ? `<button type="button" class="secondary" data-forget="${escapeHtml(d.deviceId)}">${escapeHtml(t("pairing.forget"))}</button>`
              : `<button type="button" data-revoke="${escapeHtml(d.deviceId)}">${escapeHtml(t("pairing.revoke"))}</button>`;
            return `<li class="pairing-code-row" data-device-state="${state}" data-device="${escapeHtml(d.deviceId)}">
              <div class="pairing-code-main">
                <strong>${escapeHtml(d.label || d.deviceId)}</strong>
                <div class="muted">${escapeHtml(stateLabel)}</div>
                ${assign}
              </div>
              ${action}
            </li>`;
          })
          .join("");

        el.innerHTML = shell(`
          <p class="muted pairing-note">${escapeHtml(t("pairing.meshIntro"))}</p>
          <div class="card pairing-invite">
            <label class="pairing-field">
              <span>${escapeHtml(t("pairing.inviteProfile"))}</span>
              <select id="pairing-invite-profile" ${accounts.length ? "" : "disabled"}>
                ${inviteOptions || `<option value="">${escapeHtml(t("profile.noneSelected"))}</option>`}
              </select>
              <span class="muted">${escapeHtml(t("pairing.inviteProfileDetail"))}</span>
            </label>
          </div>

          <section class="pairing-route" data-route="qr" aria-labelledby="pairing-qr-heading">
            <div class="pairing-route-head">
              <h3 id="pairing-qr-heading">${escapeHtml(t("pairing.qrTitle"))}</h3>
              <span class="badge">${escapeHtml(t("pairing.qrPrimary"))}</span>
            </div>
            <p class="muted">${escapeHtml(t("pairing.qrDetail"))}</p>
            <p class="muted" data-mesh-route="${meshHosting ? "ready" : "unavailable"}">${escapeHtml(
              meshHosting ? t("pairing.qrMeshHosting") : t("pairing.qrMeshUnavailable"),
            )}</p>
            <div id="pairing-qr-panel"><p class="muted" role="status">${escapeHtml(t("pairing.qrBusy"))}</p></div>
            <button type="button" id="pairing-qr-fresh" class="secondary">${escapeHtml(t("pairing.qrAction"))}</button>
          </section>

          <section class="pairing-route" data-route="manual" aria-labelledby="pairing-manual-heading">
            <h3 id="pairing-manual-heading">${escapeHtml(t("pairing.manualTitle"))}</h3>
            <p class="muted">${escapeHtml(t("pairing.manualDetail"))}</p>
            <div class="pairing-form" id="pairing-manual-form">
              <label class="pairing-field">
                <span>${escapeHtml(t("pairing.manualAddress"))}</span>
                <input id="pairing-manual-address" type="text" autocomplete="off" spellcheck="false"
                  placeholder="${escapeHtml(t("pairing.manualAddressPlaceholder"))}" />
                <span class="muted">${escapeHtml(t("pairing.manualAddressDetail"))}</span>
                ${
                  lanHintAddress
                    ? `<span class="muted">${escapeHtml(t("pairing.manualLanHint", { address: lanHintAddress }))}</span>`
                    : ""
                }
              </label>
              <label class="pairing-field">
                <span>${escapeHtml(t("pairing.manualToken"))}</span>
                <input id="pairing-manual-token" type="text" autocomplete="off" spellcheck="false"
                  maxlength="${USER_PAIRING_TOKEN_MAX_LEN}"
                  placeholder="${escapeHtml(t("pairing.manualTokenPlaceholder"))}" />
                <span class="muted">${escapeHtml(t("pairing.manualTokenDetail"))}</span>
              </label>
              <button type="button" id="pairing-manual-mint">${escapeHtml(t("pairing.manualAction"))}</button>
              <p id="pairing-manual-error" class="muted" role="alert" hidden></p>
            </div>
            <div id="pairing-manual-result" hidden></div>
          </section>

          <section class="pairing-route" data-route="ssh" aria-labelledby="pairing-ssh-heading">
            <h3 id="pairing-ssh-heading">${escapeHtml(t("pairing.sshTitle"))}</h3>
            <p class="muted">${escapeHtml(t("pairing.sshDetail"))}</p>
            <p class="muted pairing-ssh-prerequisite">${escapeHtml(t("pairing.sshPrerequisite"))}</p>
            <dl class="pairing-facts">
              <div><dt>${escapeHtml(t("pairing.sshHost"))}</dt><dd>${escapeHtml(t("pairing.sshHostDetail"))}</dd></div>
              <div><dt>${escapeHtml(t("pairing.sshPort"))}</dt><dd>${escapeHtml(t("pairing.sshPortDetail"))}</dd></div>
              <div><dt>${escapeHtml(t("pairing.sshUser"))}</dt><dd>${escapeHtml(t("pairing.sshUserDetail"))}</dd></div>
              <div><dt>${escapeHtml(t("pairing.sshDaemon"))}</dt><dd>${escapeHtml(
                daemonLoopback
                  ? t("pairing.sshDaemonDetail", { address: daemonLoopback })
                  : t("pairing.sshDaemonUnknown"),
              )}</dd></div>
              <div><dt>${escapeHtml(t("pairing.sshToken"))}</dt><dd>${escapeHtml(t("pairing.sshTokenDetail"))}</dd></div>
            </dl>
            <p class="muted">${escapeHtml(t("pairing.sshNotInCode"))}</p>
          </section>

          <section class="pairing-route" data-route="phones" aria-labelledby="pairing-phones-heading">
            <h3 id="pairing-phones-heading">${escapeHtml(t("pairing.phonesTitle"))}</h3>
            <p class="muted">${escapeHtml(t("pairing.manage"))}</p>
            ${
              deviceRows
                ? `<ul class="pairing-code-list">${deviceRows}</ul>`
                : `<p class="muted">${escapeHtml(t("pairing.noDevices"))}</p>`
            }
          </section>`);
        wireTabs();

        const qrPanel = document.getElementById("pairing-qr-panel");
        const freshBtn = document.getElementById("pairing-qr-fresh");
        let pairingUri = "";

        const showQrOutcome = async (outcome) => {
          if (!qrPanel) return;
          if (!outcome.ok) {
            qrPanel.innerHTML = `<p class="muted" role="alert">${escapeHtml(outcome.message)}</p>
              <button type="button" id="pairing-qr-retry">${escapeHtml(t("pairing.qrAction"))}</button>`;
            document.getElementById("pairing-qr-retry")?.addEventListener("click", () => {
              void mintQr(true);
            });
            return;
          }
          pairingUri = outcome.uri;
          cachedPairingMint = {
            uri: outcome.uri,
            ...(outcome.deviceId ? { deviceId: outcome.deviceId } : {}),
            ...(outcome.accountId ? { accountId: outcome.accountId } : { accountId: pairingInviteAccountId() }),
          };
          const qrHtml = await renderPairingQrHtml(pairingUri);
          qrPanel.innerHTML = `<div class="pairing-mint" data-testid="pairing-panel">
            ${qrHtml}
            <label class="pairing-uri-label">${escapeHtml(t("pairing.uriLabel"))}
              <textarea id="pairing-uri" class="pairing-uri" readonly rows="3"></textarea>
            </label>
            <div class="row pairing-actions">
              <button type="button" id="pairing-copy">${escapeHtml(t("pairing.copy"))}</button>
            </div>
            <p class="muted">${escapeHtml(t("pairing.secret"))}</p>
          </div>`;
          const uriEl = document.getElementById("pairing-uri");
          if (uriEl) {
            uriEl.value = pairingUri;
            uriEl.addEventListener("focus", () => uriEl.select());
          }
          document.getElementById("pairing-copy")?.addEventListener("click", async () => {
            const ok = await copyText(pairingUri);
            const btn = document.getElementById("pairing-copy");
            if (btn) btn.textContent = ok ? t("pairing.copied") : t("pairing.copyFailed");
            if (ok) showToast(t("pairing.copied"), "ok");
          });
        };

        let qrBusy = false;
        const mintQr = async (fresh) => {
          if (qrBusy) return;
          const inviteId = pairingInviteAccountId();
          if (!fresh && cachedPairingMint?.uri) {
            const sameProfile =
              !cachedPairingMint.accountId || cachedPairingMint.accountId === inviteId;
            const stillListed =
              !cachedPairingMint.deviceId ||
              devices.some((d) => d.deviceId === cachedPairingMint.deviceId && !d.revoked);
            if (sameProfile && stillListed) {
              await showQrOutcome({
                ok: true,
                uri: cachedPairingMint.uri,
                deviceId: cachedPairingMint.deviceId,
                accountId: cachedPairingMint.accountId,
              });
              return;
            }
            cachedPairingMint = null;
          }
          qrBusy = true;
          if (freshBtn) {
            freshBtn.disabled = true;
            freshBtn.textContent = t("pairing.qrBusy");
          }
          if (qrPanel) {
            qrPanel.innerHTML = `<p class="muted" role="status">${escapeHtml(t("pairing.qrBusy"))}</p>`;
          }
          try {
            const outcome = await mintPairingCode({
              ...(fresh ? { fresh: true } : {}),
              accountId: inviteId,
            });
            if (outcome.ok) {
              cachedPairingMint = {
                uri: outcome.uri,
                ...(outcome.deviceId ? { deviceId: outcome.deviceId } : {}),
                accountId: inviteId,
              };
              qrBusy = false;
              await showView("pairing");
              return;
            }
            await showQrOutcome(outcome);
          } catch (err) {
            await showQrOutcome({
              ok: false,
              message: err instanceof Error ? err.message : String(err),
            });
          }
          qrBusy = false;
          if (freshBtn) {
            freshBtn.disabled = false;
            freshBtn.textContent = t("pairing.qrAction");
          }
        };

        document.getElementById("pairing-invite-profile")?.addEventListener("change", (ev) => {
          inviteAccountId = String(ev.target.value || "");
          cachedPairingMint = null;
          void mintQr(true);
        });

        freshBtn?.addEventListener("click", () => {
          void mintQr(true);
        });
        void mintQr(false);

        document.getElementById("pairing-manual-mint")?.addEventListener("click", async () => {
          const errEl = document.getElementById("pairing-manual-error");
          const resultEl = document.getElementById("pairing-manual-result");
          const address = String(document.getElementById("pairing-manual-address")?.value || "").trim();
          const rawToken = String(document.getElementById("pairing-manual-token")?.value || "");
          if (errEl) {
            errEl.hidden = true;
            errEl.textContent = "";
          }
          if (!address) {
            if (errEl) {
              errEl.hidden = false;
              errEl.textContent = t("pairing.manualAddressMissing");
            }
            return;
          }
          const normalized = normalizeUserPairingToken(rawToken);
          if (!normalized.ok) {
            if (errEl) {
              errEl.hidden = false;
              errEl.textContent =
                normalized.reason === "length"
                  ? t("pairing.manualTokenLength")
                  : t("pairing.manualTokenCharset");
            }
            return;
          }
          const btn = document.getElementById("pairing-manual-mint");
          if (btn) {
            btn.disabled = true;
            btn.textContent = t("pairing.manualBusy");
          }
          const outcome = await mintPairingCode({
            host: address,
            token: normalized.token,
            deviceLabel: "Phone",
            accountId: pairingInviteAccountId(),
          });
          if (btn) {
            btn.disabled = false;
            btn.textContent = t("pairing.manualAction");
          }
          if (!outcome.ok) {
            if (errEl) {
              errEl.hidden = false;
              errEl.textContent = outcome.message;
            }
            if (resultEl) resultEl.hidden = true;
            return;
          }
          const link = readPairingLink(outcome.uri);
          if (resultEl) {
            resultEl.hidden = false;
            const fields = [];
            if (link.address) {
              fields.push(`<div class="pairing-copy-field">
                <span>${escapeHtml(t("pairing.manualAddress"))}</span>
                <code>${escapeHtml(link.address)}</code>
                <button type="button" class="secondary" data-copy="${escapeHtml(link.address)}">${escapeHtml(t("pairing.fieldCopy"))}</button>
              </div>`);
            }
            if (link.token) {
              fields.push(`<div class="pairing-copy-field">
                <span>${escapeHtml(t("pairing.manualToken"))}</span>
                <code>${escapeHtml(link.token)}</code>
                <button type="button" class="secondary" data-copy="${escapeHtml(link.token)}">${escapeHtml(t("pairing.fieldCopy"))}</button>
              </div>`);
            }
            resultEl.innerHTML = `${fields.join("")}<p class="muted">${escapeHtml(t("pairing.secret"))}</p>`;
            resultEl.querySelectorAll("[data-copy]").forEach((b) => {
              b.addEventListener("click", async () => {
                const ok = await copyText(b.getAttribute("data-copy") || "");
                b.textContent = ok ? t("pairing.copied") : t("pairing.copyFailed");
              });
            });
          }
          await showView("pairing");
        });

        el.querySelectorAll("[data-assign]").forEach((sel) => {
          sel.addEventListener("change", async () => {
            const deviceId = sel.getAttribute("data-assign");
            if (!deviceId) return;
            const next = String(sel.value || "");
            const ans = await rpc("home.setDeviceAccounts", {
              deviceId,
              accountIds: next ? [next] : [],
            });
            if (ans.error) {
              showToast(errMsg(ans) || t("pairing.assignFailed"), "err");
              await showView("pairing");
              return;
            }
            showToast(t("pairing.assignOk"), "ok");
          });
        });

        el.querySelectorAll("[data-revoke]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const deviceId = btn.getAttribute("data-revoke");
            if (!deviceId) return;
            const ans = await rpc("home.revokePairedDevice", { deviceId });
            if (ans.error) showToast(errMsg(ans) || t("pairing.revokeFailed"), "err");
            if (cachedPairingMint?.deviceId === deviceId) cachedPairingMint = null;
            await showView("pairing");
          });
        });
        el.querySelectorAll("[data-forget]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const deviceId = btn.getAttribute("data-forget");
            if (!deviceId) return;
            const ans = await rpc("home.forgetPairedDevice", { deviceId });
            if (ans.error) showToast(errMsg(ans) || t("pairing.forgetFailed"), "err");
            if (cachedPairingMint?.deviceId === deviceId) cachedPairingMint = null;
            await showView("pairing");
          });
        });
        return;
      }

      // Channels: Chat-only IM bots (Design §5.0 catalog) + sender → profile links.
      // Smart-home object binding lives on Connections → Home Assistant / MQTT.
      if (connectionsTab === "channels") {
        const chatIds = CHAT_BOTS.map((b) => b.id);
        const statusResults = await Promise.all(
          chatIds.map((id) => rpc("home.getChannelStatus", { id }).catch(() => null)),
        );
        const statusById = Object.fromEntries(
          chatIds.map((id, i) => [id, statusResults[i]?.result || {}]),
        );
        const bindingsBody = await rpc("home.listBindings", {}).catch(() => ({
          result: { bindings: [] },
        }));
        const chatIdSet = new Set(chatIds);
        const chatBindings = (bindingsBody.result?.bindings || []).filter(
          (b) => b.kind === "sender" && chatIdSet.has(b.channel),
        );
        const profileOpts = profileOptionsHtml(aid, accounts);
        const statusLine = (r) =>
          [
            r.enabled ? t("channels.haStatusEnabled") : t("channels.haStatusDisabled"),
            r.healthy === true
              ? t("channels.mqttStatusHealthy")
              : r.healthy === false
                ? t("channels.mqttStatusUnhealthy")
                : null,
            r.detail ? String(r.detail) : null,
          ]
            .filter(Boolean)
            .join(" · ") || t("channels.statusUnknown");
        const bindCards = chatBindings
          .map((b) => {
            const profile =
              accounts.find((a) => a.accountId === b.accountId)?.displayName || b.accountId || "";
            return `<li class="im-binding-row">
              <div class="im-binding-meta">
                <strong>${escapeHtml(b.channel || "")}</strong>
                <code>${escapeHtml(b.senderId || b.deviceId || "")}</code>
                <span class="muted">→</span>
                <span>${escapeHtml(profile)}</span>
              </div>
              <button type="button" class="secondary" data-unbind="${escapeHtml(b.bindingId || "")}">${escapeHtml(t("bindings.remove"))}</button>
            </li>`;
          })
          .join("");
        const botCards = CHAT_BOTS.map((bot) => {
          const draft = chatBotDrafts[bot.id] || {};
          // Hydrate non-secret config from daemon status so reload + Save cannot wipe agentId etc.
          const stored = statusById[bot.id]?.config;
          if (stored && typeof stored === "object") {
            for (const [k, v] of Object.entries(stored)) {
              if (v == null || v === "") continue;
              if (typeof draft[k] === "string" && draft[k].trim()) continue;
              draft[k] = typeof v === "string" || typeof v === "number" ? String(v) : draft[k];
            }
          }
          const formId = `${bot.id}-config`;
          const secretFields = (bot.secrets || [])
            .map(
              (s) => `<label>${escapeHtml(t(s.labelKey))}
              <input name="${escapeHtml(s.name)}" type="password" autocomplete="off" placeholder="${escapeHtml(t("channels.tokenKeep"))}" value="" /></label>`,
            )
            .join("");
          const configFields = (bot.configFields || [])
            .map(
              (f) => `<label>${escapeHtml(t(f.labelKey))}
              <input name="${escapeHtml(f.name)}" ${f.required ? "required" : ""} value="${escapeHtml(String(draft[f.name] || ""))}" /></label>`,
            )
            .join("");
          const advancedFields = (bot.advanced || [])
            .map(
              (f) => `<label>${escapeHtml(t(f.labelKey))}
              <input name="${escapeHtml(f.name)}" placeholder="${escapeHtml(f.placeholder || "")}" value="${escapeHtml(String(draft[f.name] || (f.name === "channelAccount" ? "default" : "")))}" /></label>`,
            )
            .join("");
          // Keep V-UX-3 ids for Telegram (#tg-config / #tg-enable / #tg-disable).
          const enableId = bot.id === "telegram" ? "tg-enable" : `${bot.id}-enable`;
          const disableId = bot.id === "telegram" ? "tg-disable" : `${bot.id}-disable`;
          const formAttr = bot.id === "telegram" ? 'id="tg-config"' : `id="${formId}"`;
          const enabled = statusById[bot.id]?.enabled === true;
          return `<form ${formAttr} class="card im-step-card" data-chat-bot="${escapeHtml(bot.id)}">
            <strong class="im-step-title">${escapeHtml(t(bot.titleKey))}</strong>
            <p class="muted" id="${escapeHtml(bot.id)}-status-line">${escapeHtml(statusLine(statusById[bot.id] || {}))}</p>
            <p class="muted ha-demo-body">${escapeHtml(t(bot.bodyKey))}</p>
            ${secretFields}
            ${configFields}
            <details class="channel-install-hint">
              <summary class="muted">${escapeHtml(t("channels.advanced"))}</summary>
              ${advancedFields}
              <p class="muted ha-intro-docs"><code>${escapeHtml(bot.doc)}</code></p>
            </details>
            <p class="muted">${escapeHtml(t(bot.hintKey))}</p>
            <p class="muted">${escapeHtml(t("channels.autoSaveHint"))}</p>
            <div class="row im-power-row" id="${escapeHtml(bot.id)}-power-row">
              <button type="button" id="${enableId}"${enabled ? " hidden" : ""}>${escapeHtml(t("channels.enable"))}</button>
              <button type="button" class="secondary" id="${disableId}"${enabled ? "" : " hidden"}>${escapeHtml(t("channels.disable"))}</button>
            </div>
          </form>`;
        }).join("");
        // Link only offers connections that are actually enabled (configured + running).
        const linkableBots = CHAT_BOTS.filter((b) => statusById[b.id]?.enabled === true);
        const channelOpts = linkableBots.length
          ? linkableBots
              .map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(t(b.titleKey))}</option>`)
              .join("")
          : `<option value="" disabled selected>${escapeHtml(t("channels.bindNoChannels"))}</option>`;
        el.innerHTML = shell(`
          <section class="channel-intro im-intro" aria-labelledby="im-intro-title">
            <h3 id="im-intro-title">${escapeHtml(t("channels.introTitle"))}</h3>
            <p class="lede">${escapeHtml(t("channels.introLede"))}</p>
            <ul class="ha-intro-list">
              <li>${escapeHtml(t("channels.introItemPhones"))}</li>
              <li>${escapeHtml(t("channels.introItemChatOnly"))}</li>
              <li>${escapeHtml(t("channels.introItemChat"))}</li>
            </ul>
          </section>

          <section class="channel-intro im-link-section" aria-labelledby="im-link-title">
            <h3 id="im-link-title">${escapeHtml(t("channels.linkSectionTitle"))}</h3>
            <p class="lede">${escapeHtml(t("channels.linkSectionLede"))}</p>
            <ul class="ha-intro-list">
              <li>${escapeHtml(t("channels.linkIntroItemDm"))}</li>
              <li>${escapeHtml(t("channels.linkIntroItemId"))}</li>
              <li>${escapeHtml(t("channels.linkIntroItemPick"))}</li>
              <li>${escapeHtml(t("channels.linkIntroItemMulti"))}</li>
            </ul>
            <form id="tg-bind" class="card im-step-card">
              <p class="muted ha-demo-body">${escapeHtml(t("channels.bindChatHint"))}</p>
              ${
                linkableBots.length === 0
                  ? `<p class="muted">${escapeHtml(t("channels.bindNeedChannel"))}</p>`
                  : ""
              }
              <label>${escapeHtml(t("channels.channel"))}
                <select name="channel" required ${linkableBots.length ? "" : "disabled"}>${channelOpts}</select>
              </label>
              <label>${escapeHtml(t("channels.senderId"))}
                <input name="senderId" required placeholder="sender id" ${linkableBots.length ? "" : "disabled"} />
              </label>
              <label>${escapeHtml(t("channels.profile"))}
                <select name="accountId" required ${linkableBots.length ? "" : "disabled"}>${profileOpts}</select>
              </label>
              <label>${escapeHtml(t("channels.channelAccount"))}
                <input name="channelAccount" value="default" ${linkableBots.length ? "" : "disabled"} />
              </label>
              <div class="row">
                <button type="submit" ${linkableBots.length ? "" : "disabled"}>${escapeHtml(t("channels.bind"))}</button>
              </div>
              <h4 class="im-bindings-heading">${escapeHtml(t("channels.bindingsTitle"))}</h4>
              <p class="muted ha-demo-body">${escapeHtml(t("channels.bindingsHint"))}</p>
              <ul class="im-binding-list">${bindCards || `<li class="muted">${escapeHtml(t("channels.noTelegramBindings"))}</li>`}</ul>
            </form>
          </section>

          <section class="channel-intro im-connections-section" aria-labelledby="im-connections-title">
            <h3 id="im-connections-title">${escapeHtml(t("channels.connectionsSectionTitle"))}</h3>
            <p class="lede">${escapeHtml(t("channels.connectionsSectionLede"))}</p>
            <p class="muted ha-intro-docs">${escapeHtml(t("channels.guide"))}
              <code>docs/telegram-demo-setup.md</code> · <code>docs/discord-setup.md</code> ·
              <code>docs/slack-setup.md</code> · <code>docs/feishu-setup.md</code> ·
              <code>docs/dingtalk-setup.md</code> · <code>docs/wecom-setup.md</code></p>
            ${botCards}
          </section>`);
        wireTabs();

        const secretNamesFor = (bot) => new Set((bot.secrets || []).map((s) => s.name));
        const configNamesFor = (bot) =>
          new Set([
            ...((bot.configFields || []).map((f) => f.name)),
            ...((bot.advanced || []).map((f) => f.name)),
          ]);

        /** Keep Link form channel list in sync when a bot enables/disables without full remount. */
        const refreshLinkChannelSelect = () => {
          const sel = document.querySelector('#tg-bind select[name="channel"]');
          if (!sel) return;
          const enabledBots = CHAT_BOTS.filter((b) => statusById[b.id]?.enabled === true);
          const prev = sel.value;
          if (enabledBots.length === 0) {
            sel.innerHTML = `<option value="" disabled selected>${escapeHtml(t("channels.bindNoChannels"))}</option>`;
            sel.disabled = true;
          } else {
            sel.innerHTML = enabledBots
              .map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(t(b.titleKey))}</option>`)
              .join("");
            sel.disabled = false;
            if (enabledBots.some((b) => b.id === prev)) sel.value = prev;
          }
          for (const name of ["senderId", "accountId", "channelAccount"]) {
            const field = document.querySelector(`#tg-bind [name="${name}"]`);
            if (field) field.disabled = enabledBots.length === 0;
          }
          const submit = document.querySelector('#tg-bind button[type="submit"]');
          if (submit) submit.disabled = enabledBots.length === 0;
        };

        for (const bot of CHAT_BOTS) {
          const draft = chatBotDrafts[bot.id];
          const formId = bot.id === "telegram" ? "tg-config" : `${bot.id}-config`;
          const enableId = bot.id === "telegram" ? "tg-enable" : `${bot.id}-enable`;
          const disableId = bot.id === "telegram" ? "tg-disable" : `${bot.id}-disable`;
          const secrets = secretNamesFor(bot);
          const configs = configNamesFor(bot);
          const requiredConfig = new Set(
            (bot.configFields || []).filter((f) => f.required).map((f) => f.name),
          );

          const syncDraft = () => {
            const form = document.getElementById(formId);
            if (!form || !draft) return;
            const fd = new FormData(form);
            for (const key of configs) {
              const v = String(fd.get(key) || "").trim();
              if (key === "channelAccount") draft[key] = v || "default";
              else draft[key] = v;
            }
            for (const key of secrets) {
              const v = String(fd.get(key) || "");
              if (v.trim()) draft[key] = v.trim();
            }
          };

          const syncPowerButtons = (enabled) => {
            const enBtn = document.getElementById(enableId);
            const disBtn = document.getElementById(disableId);
            if (enBtn) enBtn.hidden = enabled === true;
            if (disBtn) disBtn.hidden = enabled !== true;
          };

          const refreshStatusLine = async () => {
            const line = document.getElementById(`${bot.id}-status-line`);
            const st = await rpc("home.getChannelStatus", { id: bot.id }).catch(() => null);
            const r = st?.result || {};
            statusById[bot.id] = r;
            if (line) {
              line.textContent =
                [
                  r.enabled ? t("channels.haStatusEnabled") : t("channels.haStatusDisabled"),
                  r.healthy === true
                    ? t("channels.mqttStatusHealthy")
                    : r.healthy === false
                      ? t("channels.mqttStatusUnhealthy")
                      : null,
                  r.detail ? String(r.detail) : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || t("channels.statusUnknown");
            }
            syncPowerButtons(r.enabled === true);
            refreshLinkChannelSelect();
          };

          /** Save config/secrets. Pass enable:true to also start the channel. */
          const persist = async ({ quiet = false, enable = false } = {}) => {
            syncDraft();
            const config = { channelAccount: draft.channelAccount || "default" };
            for (const key of configs) {
              if (key === "channelAccount") continue;
              const v = draft[key];
              if (v) config[key] = v;
              else if (!requiredConfig.has(key)) {
                // Explicit empty clears optional advanced fields via loader merge.
                config[key] = "";
              }
            }
            for (const key of requiredConfig) {
              if (!draft[key]) {
                if (!quiet) showToast(t("channels.needToken"), "err");
                return { ok: false };
              }
            }
            const secretBag = {};
            for (const key of secrets) {
              if (draft[key]) secretBag[key] = draft[key];
            }
            const st = statusById[bot.id] || {};
            const alreadyConfigured =
              st.enabled === true ||
              st.healthy === true ||
              (st.config && typeof st.config === "object" && Object.keys(st.config).length > 0);
            // Blank secret inputs mean "keep stored" once the channel was configured (tokenKeep).
            if (Object.keys(secretBag).length === 0 && !alreadyConfigured) {
              if (!quiet) showToast(t("channels.needToken"), "err");
              return { ok: false };
            }
            const ans = await rpc("home.setChannelConfig", {
              id: bot.id,
              config,
              ...(Object.keys(secretBag).length ? { secrets: secretBag } : {}),
            });
            if (ans.error) {
              if (!quiet) showToast(errMsg(ans) || t("channels.bindFailed"), "err");
              return { ok: false };
            }
            if (enable) {
              const en = await rpc("home.enableChannel", { id: bot.id });
              if (en.error && !/already|enabled/i.test(errMsg(en) || "")) {
                if (!quiet) showToast(errMsg(en) || t("channels.bindFailed"), "err");
                return { ok: false };
              }
            }
            return { ok: true };
          };

          /** Ready to autosave credentials (does not enable). */
          const canAutoSave = () => {
            syncDraft();
            for (const key of requiredConfig) {
              if (!draft[key]) return false;
            }
            const st = statusById[bot.id] || {};
            const alreadyConfigured =
              st.enabled === true ||
              st.healthy === true ||
              (st.config && typeof st.config === "object" && Object.keys(st.config).length > 0);
            const hasSecretDraft = [...secrets].some((k) => draft[k]);
            return hasSecretDraft || alreadyConfigured;
          };

          let saveTimer = 0;
          const scheduleAutoSave = () => {
            clearTimeout(saveTimer);
            saveTimer = setTimeout(async () => {
              if (!canAutoSave()) return;
              // Save only — Enable is explicit so Disable is not silently undone by typing.
              const saved = await persist({ quiet: true, enable: false });
              if (saved.ok) await refreshStatusLine();
            }, 600);
          };

          const formEl = document.getElementById(formId);
          formEl?.addEventListener("input", scheduleAutoSave);
          formEl?.addEventListener("change", scheduleAutoSave);
          formEl?.addEventListener("submit", (ev) => {
            ev.preventDefault();
          });
          document.getElementById(enableId)?.addEventListener("click", async () => {
            clearTimeout(saveTimer);
            const saved = await persist({ quiet: false, enable: true });
            if (!saved.ok) return;
            showToast(t("channels.enabledOkGeneric", { name: t(bot.titleKey) }), "ok");
            await showView("channels");
          });
          document.getElementById(disableId)?.addEventListener("click", async () => {
            clearTimeout(saveTimer);
            const ans = await rpc("home.disableChannel", { id: bot.id });
            if (ans.error) {
              showToast(errMsg(ans), "err");
              return;
            }
            showToast(t("channels.disabledOkGeneric", { name: t(bot.titleKey) }), "ok");
            await showView("channels");
          });
        }

        document.getElementById("tg-bind")?.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const fd = new FormData(ev.target);
          const accountIdParam = String(fd.get("accountId") || aid || "");
          const channel = String(fd.get("channel") || "telegram").trim() || "telegram";
          if (!accountIdParam) {
            showToast(t("profile.pick"), "err");
            return;
          }
          const ans = await rpc("home.setBinding", {
            channel,
            channelAccount: String(fd.get("channelAccount") || "default"),
            senderId: String(fd.get("senderId") || "").trim(),
            accountId: accountIdParam,
          });
          if (ans.error) {
            showToast(errMsg(ans) || t("channels.bindFailed"), "err");
            return;
          }
          showToast(t("channels.bound"), "ok");
          await showView("channels");
        });
        el.querySelectorAll("[data-unbind]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const bindingId = btn.getAttribute("data-unbind");
            if (!bindingId) return;
            const ans = await rpc("home.removeBinding", { bindingId });
            if (ans.error) {
              showToast(errMsg(ans) || t("bindings.removeFailed"), "err");
              return;
            }
            await showView("channels");
          });
        });
        return;
      }

      // MQTT (dedicated Connections tab — same auto-save / Test / demo pattern as HA)
      if (connectionsTab === "mqtt") {
        const [mqttSt, demoMqttSt] = await Promise.all([
          rpc("home.getChannelStatus", { id: "mqtt" }).catch(() => null),
          rpc("home.getDemoMqttStatus").catch(() => null),
        ]);
        const mqttResult = mqttSt?.result || {};
        if (mqttResult.enabled === false) {
          const en = await rpc("home.enableChannel", { id: "mqtt" }).catch(() => null);
          if (!en?.error) {
            const refreshed = await rpc("home.getChannelStatus", { id: "mqtt" }).catch(() => null);
            Object.assign(mqttResult, refreshed?.result || {});
            await refreshHaHomeChatReady();
          }
        }
        const demoMqttRunning = demoMqttSt?.result?.running === true;
        const demoBrokerUrl = demoMqttSt?.result?.brokerUrl || "";
        const demoUsername = demoMqttSt?.result?.username || "";
        const demoPassword = demoMqttSt?.result?.password || "";
        // When demo is running, always show its URL + credentials (like HA demo token).
        if (demoMqttRunning) {
          if (demoBrokerUrl) mqttConfigDraft.brokerUrl = demoBrokerUrl;
          if (demoUsername) mqttConfigDraft.username = demoUsername;
          if (demoPassword) mqttConfigDraft.password = demoPassword;
        }
        const mqttBits = [
          mqttResult.ready ? t("channels.haStatusReady") : t("channels.haStatusNotReady"),
          mqttResult.enabled ? t("channels.haStatusEnabled") : t("channels.haStatusDisabled"),
          mqttResult.healthy === true
            ? t("channels.mqttStatusHealthy")
            : mqttResult.healthy === false
              ? t("channels.mqttStatusUnhealthy")
              : null,
          demoMqttRunning ? t("channels.mqttStatusDemoOn") : null,
        ].filter(Boolean);
        const brokerUrlValue =
          mqttConfigDraft.brokerUrl || (demoMqttRunning ? demoBrokerUrl : "");
        const usernameValue =
          mqttConfigDraft.username || (demoMqttRunning ? demoUsername : "");
        const mqttBind = await sourceBindingPanel({
          channel: "mqtt",
          aid: accountId(),
        });
        el.innerHTML = shell(`
          <section class="mqtt-intro channel-intro" aria-labelledby="mqtt-intro-title">
            <h3 id="mqtt-intro-title">${escapeHtml(t("channels.mqttIntroTitle"))}</h3>
            <p class="lede">${escapeHtml(t("channels.mqttIntroLede"))}</p>
            <ul class="ha-intro-list">
              <li>${escapeHtml(t("channels.mqttIntroItemBus"))}</li>
              <li>${escapeHtml(t("channels.mqttIntroItemNotBroker"))}</li>
              <li>${escapeHtml(t("channels.mqttIntroItemTools"))}</li>
              <li>${escapeHtml(t("channels.mqttIntroItemBind"))}</li>
              <li>${escapeHtml(t("channels.mqttIntroItemStatus"))}</li>
            </ul>
            <p class="muted ha-intro-docs">${escapeHtml(t("channels.mqttGuide"))} <code>docs/mqtt-setup.md</code></p>
          </section>
          <p class="muted" id="mqtt-status-line">${escapeHtml(mqttBits.join(" · ") || t("channels.mqttStatusUnknown"))}</p>
          <div class="card ha-demo-card">
            <strong>${escapeHtml(t("channels.mqttDemoTitle"))}</strong>
            <p class="muted ha-demo-body">${escapeHtml(t("channels.mqttDemoBody"))}</p>
            <div class="row">
              <button type="button" id="mqtt-demo-toggle">${escapeHtml(
                demoMqttRunning ? t("channels.mqttDemoStop") : t("channels.mqttDemoStart"),
              )}</button>
              ${
                demoMqttRunning
                  ? `<button type="button" class="secondary" id="mqtt-demo-open-panel">${escapeHtml(
                      t("channels.mqttDemoOpenPanel"),
                    )}</button>`
                  : ""
              }
            </div>
          </div>
          <p class="muted">${escapeHtml(t("channels.mqttRealTitle"))}</p>
          <details class="channel-install-hint">
            <summary class="muted">${escapeHtml(t("channels.mqttInstallTitle"))}</summary>
            <p class="muted">${escapeHtml(t("channels.mqttInstallBody"))}</p>
            <ul class="muted channel-install-list">
              <li>${escapeHtml(t("channels.mqttInstallMosquitto"))}
                <a href="https://mosquitto.org/download/" target="_blank" rel="noopener">mosquitto.org/download</a>
              </li>
              <li>${escapeHtml(t("channels.mqttInstallHaAddon"))}</li>
              <li><code>mqtt://127.0.0.1:1883</code> — ${escapeHtml(t("channels.mqttInstallLocal"))}</li>
            </ul>
          </details>
          <form id="mqtt-config" class="card">
            <label>${escapeHtml(t("channels.brokerUrl"))}
              <input name="brokerUrl" placeholder="mqtt://127.0.0.1:1883" value="${escapeHtml(brokerUrlValue)}" />
            </label>
            <label>${escapeHtml(t("channels.username"))}
              <input name="username" autocomplete="off" value="${escapeHtml(usernameValue)}" />
            </label>
            <label>${escapeHtml(t("channels.password"))}
              <input name="password" type="password" autocomplete="off" placeholder="${escapeHtml(t("channels.mqttPasswordKeep"))}" value="${escapeHtml(
                mqttConfigDraft.password || (demoMqttRunning ? demoPassword : ""),
              )}" />
            </label>
            <p class="muted">${escapeHtml(t("channels.mqttAutoSaveHint"))}</p>
            <p id="mqtt-test-status" class="ha-test-status muted" role="status" aria-live="polite"></p>
            <div class="row">
              <button type="button" id="mqtt-test">${escapeHtml(t("channels.mqttTest"))}</button>
            </div>
          </form>
          ${mqttBind.html}`);
        wireTabs();
        mqttBind.wire(el);
        const mqttPassInput = el.querySelector('#mqtt-config input[name="password"]');
        if (mqttPassInput && mqttConfigDraft.password) {
          mqttPassInput.value = mqttConfigDraft.password;
        }

        const setMqttTestStatus = (message, kind = "") => {
          const statusEl = document.getElementById("mqtt-test-status");
          if (!statusEl) return;
          statusEl.textContent = message || "";
          statusEl.className = `ha-test-status${kind === "ok" ? " ok" : kind === "err" ? " err" : " muted"}`;
        };

        const syncMqttDraftFromForm = () => {
          const form = document.getElementById("mqtt-config");
          if (!form) return;
          const fd = new FormData(form);
          mqttConfigDraft.brokerUrl = String(fd.get("brokerUrl") || "").trim();
          mqttConfigDraft.username = String(fd.get("username") || "").trim();
          const pass = String(fd.get("password") || "");
          if (pass.trim()) mqttConfigDraft.password = pass.trim();
        };

        const refreshMqttStatusLine = async () => {
          const line = document.getElementById("mqtt-status-line");
          if (!line) return;
          const [st, demo] = await Promise.all([
            rpc("home.getChannelStatus", { id: "mqtt" }).catch(() => null),
            rpc("home.getDemoMqttStatus").catch(() => null),
          ]);
          const r = st?.result || {};
          const bits = [
            r.ready ? t("channels.haStatusReady") : t("channels.haStatusNotReady"),
            r.enabled ? t("channels.haStatusEnabled") : t("channels.haStatusDisabled"),
            r.healthy === true
              ? t("channels.mqttStatusHealthy")
              : r.healthy === false
                ? t("channels.mqttStatusUnhealthy")
                : null,
            demo?.result?.running ? t("channels.mqttStatusDemoOn") : null,
          ].filter(Boolean);
          line.textContent = bits.join(" · ") || t("channels.mqttStatusUnknown");
          return r;
        };

        const persistMqttConfig = async ({ quiet = false } = {}) => {
          syncMqttDraftFromForm();
          const brokerUrl = mqttConfigDraft.brokerUrl;
          if (!brokerUrl) {
            if (!quiet) setMqttTestStatus(t("channels.mqttNeedUrl"), "err");
            return { ok: false, brokerUrl: "" };
          }
          // Set demo on the fake broker port; clear sticky demo when pointed at a real broker
          // (merge only deletes keys when value is "" / null — Design review sticky-flag fix).
          const config = {
            brokerUrl,
            demo: /(^|[/:])18883\/?$/.test(brokerUrl) ? true : "",
          };
          const secrets = {};
          if (mqttConfigDraft.username) secrets.username = mqttConfigDraft.username;
          if (mqttConfigDraft.password) secrets.password = mqttConfigDraft.password;
          const ans = await rpc("home.setChannelConfig", {
            id: "mqtt",
            config,
            ...(Object.keys(secrets).length ? { secrets } : {}),
          });
          if (ans.error) {
            if (!quiet) setMqttTestStatus(errMsg(ans) || t("channels.mqttSavedOk"), "err");
            return { ok: false, brokerUrl };
          }
          const en = await rpc("home.enableChannel", { id: "mqtt" });
          if (en.error && !/already|enabled/i.test(errMsg(en) || "")) {
            if (!quiet) setMqttTestStatus(errMsg(en), "err");
            return { ok: false, brokerUrl };
          }
          await refreshHaHomeChatReady();
          return { ok: true, brokerUrl };
        };

        let mqttSaveTimer = 0;
        const scheduleMqttAutoSave = () => {
          syncMqttDraftFromForm();
          clearTimeout(mqttSaveTimer);
          mqttSaveTimer = setTimeout(async () => {
            if (!mqttConfigDraft.brokerUrl) return;
            const saved = await persistMqttConfig({ quiet: true });
            if (saved.ok) await refreshMqttStatusLine();
          }, 600);
        };

        document.getElementById("mqtt-config")?.addEventListener("input", scheduleMqttAutoSave);
        document.getElementById("mqtt-config")?.addEventListener("change", scheduleMqttAutoSave);
        document.getElementById("mqtt-config")?.addEventListener("submit", (ev) => {
          ev.preventDefault();
        });

        document.getElementById("mqtt-test")?.addEventListener("click", async () => {
          const btn = document.getElementById("mqtt-test");
          const prevLabel = btn?.textContent || t("channels.mqttTest");
          if (btn) {
            btn.disabled = true;
            btn.textContent = t("channels.mqttTesting");
          }
          setMqttTestStatus(t("channels.mqttTesting"));
          try {
            const saved = await persistMqttConfig({ quiet: false });
            if (!saved.ok) return;
            // Re-enable forces start()+health() so TCP probe runs with the new URL.
            await rpc("home.disableChannel", { id: "mqtt" }).catch(() => null);
            const en = await rpc("home.enableChannel", { id: "mqtt" });
            if (en.error) {
              setMqttTestStatus(errMsg(en), "err");
              return;
            }
            const st = await refreshMqttStatusLine();
            if (st?.healthy === true) {
              setMqttTestStatus(t("channels.mqttTestOk"), "ok");
            } else {
              const detail =
                typeof st?.detail === "string" && st.detail
                  ? st.detail
                  : t("channels.mqttTestFail", { url: saved.brokerUrl });
              setMqttTestStatus(detail, "err");
            }
          } finally {
            if (btn) {
              btn.disabled = false;
              btn.textContent = prevLabel;
            }
          }
        });

        document.getElementById("mqtt-demo-open-panel")?.addEventListener("click", async () => {
          const st = await rpc("home.getDemoMqttStatus").catch(() => null);
          const panelUrl = st?.result?.panelUrl;
          if (!panelUrl) {
            showToast(t("channels.mqttDemoNotRunning"), "err");
            return;
          }
          const opened = await openExternalUrl(panelUrl);
          if (opened === false) {
            showToast(t("channels.mqttDemoPanelOpenFailed", { url: panelUrl }), "err");
          }
        });

        document.getElementById("mqtt-demo-toggle")?.addEventListener("click", async () => {
          if (demoMqttRunning) {
            const ans = await rpc("home.stopDemoMqtt", {});
            if (ans.error) {
              showToast(errMsg(ans) || t("channels.mqttDemoFailed"), "err");
              return;
            }
            showToast(t("channels.mqttDemoStopped"), "ok");
            await refreshHaHomeChatReady();
            await showView("mqtt");
            return;
          }
          const aid = accountId();
          if (!aid) {
            showToast(t("profile.pick"), "err");
            return;
          }
          const ans = await rpc("home.startDemoMqtt", { accountId: aid }, { timeoutMs: 15_000 });
          if (ans.error) {
            const msg = errMsg(ans) || t("channels.mqttDemoFailed");
            const stale = /version_too_low/i.test(msg);
            showToast(stale ? t("channels.mqttDemoStaleDaemon") : msg, "err");
            return;
          }
          if (ans.result?.brokerUrl) mqttConfigDraft.brokerUrl = ans.result.brokerUrl;
          if (ans.result?.username) mqttConfigDraft.username = ans.result.username;
          if (ans.result?.password) mqttConfigDraft.password = ans.result.password;
          const panelUrl = ans.result?.panelUrl;
          if (panelUrl) {
            const opened = await openExternalUrl(panelUrl);
            if (opened === false) {
              showToast(t("channels.mqttDemoPanelOpenFailed", { url: panelUrl }), "err");
            }
          }
          showToast(t("channels.mqttDemoStarted"), "ok");
          await refreshHaHomeChatReady();
          await showView("mqtt");
        });
        return;
      }

      // Home Assistant (dedicated Connections tab)
      if (connectionsTab === "homeassistant") {
        const [haSt, demoSt] = await Promise.all([
          rpc("home.getChannelStatus", { id: "homeassistant" }).catch(() => null),
          rpc("home.getDemoHaStatus").catch(() => null),
        ]);
        const haResult = haSt?.result || {};
        // Config present but disabled → enable automatically (no separate Enable button).
        if (haResult.enabled === false) {
          const en = await rpc("home.enableChannel", { id: "homeassistant" }).catch(() => null);
          if (!en?.error) {
            const refreshed = await rpc("home.getChannelStatus", { id: "homeassistant" }).catch(
              () => null,
            );
            Object.assign(haResult, refreshed?.result || {});
            await refreshHaHomeChatReady();
          }
        }
        const demoRunning = demoSt?.result?.running === true;
        const demoBaseUrl = demoSt?.result?.baseUrl || "";
        const demoToken = demoSt?.result?.token || "";
        // When demo is running, always show its Base URL + token (same as MQTT demo).
        if (demoRunning) {
          if (demoBaseUrl) haConfigDraft.baseUrl = demoBaseUrl;
          if (demoToken) haConfigDraft.accessToken = demoToken;
        }
        const statusBits = [
          haResult.ready ? t("channels.haStatusReady") : t("channels.haStatusNotReady"),
          haResult.enabled ? t("channels.haStatusEnabled") : t("channels.haStatusDisabled"),
          demoRunning ? t("channels.haStatusDemoOn") : null,
        ].filter(Boolean);
        const baseUrlValue = haConfigDraft.baseUrl || (demoRunning ? demoBaseUrl : "");
        const tokenValue =
          haConfigDraft.accessToken || (demoRunning ? demoToken : "");
        const haBind = await sourceBindingPanel({
          channel: "homeassistant",
          aid: accountId(),
        });
        el.innerHTML = shell(`
          <section class="ha-intro" aria-labelledby="ha-intro-title">
            <h3 id="ha-intro-title">${escapeHtml(t("channels.haIntroTitle"))}</h3>
            <p class="lede">${escapeHtml(t("channels.haIntroLede"))}</p>
            <ul class="ha-intro-list">
              <li>${escapeHtml(t("channels.haIntroItemChat"))}</li>
              <li>${escapeHtml(t("channels.haIntroItemApprovals"))}</li>
              <li>${escapeHtml(t("channels.haIntroItemHomeChat"))}</li>
              <li>${escapeHtml(t("channels.haIntroItemBind"))}</li>
              <li>${escapeHtml(t("channels.haIntroItemDemo"))}</li>
            </ul>
            <p class="muted ha-intro-docs">${escapeHtml(t("channels.haGuide"))} <code>docs/homeassistant-setup.md</code></p>
          </section>
          <p class="muted" id="ha-status-line">${escapeHtml(statusBits.join(" · "))}</p>
          <div class="card ha-demo-card">
            <strong>${escapeHtml(t("channels.haDemoTitle"))}</strong>
            <p class="muted ha-demo-body">${escapeHtml(t("channels.haDemoBody"))}</p>
            <div class="row">
              <button type="button" id="ha-demo-toggle">${escapeHtml(
                demoRunning ? t("channels.haDemoStop") : t("channels.haDemoStart"),
              )}</button>
              ${
                demoRunning
                  ? `<button type="button" class="secondary" id="ha-demo-open-panel">${escapeHtml(
                      t("channels.haDemoOpenPanel"),
                    )}</button>`
                  : ""
              }
            </div>
          </div>
          <p class="muted">${escapeHtml(t("channels.haRealTitle"))}</p>
          <details class="channel-install-hint">
            <summary class="muted">${escapeHtml(t("channels.haInstallTitle"))}</summary>
            <p class="muted">${escapeHtml(t("channels.haInstallBody"))}</p>
            <ul class="muted channel-install-list">
              <li>${escapeHtml(t("channels.haInstallOs"))}
                <a href="https://www.home-assistant.io/installation/" target="_blank" rel="noopener">home-assistant.io/installation</a>
              </li>
              <li>${escapeHtml(t("channels.haInstallDocker"))}</li>
              <li>${escapeHtml(t("channels.haInstallToken"))}</li>
              <li><code>http://homeassistant.local:8123</code> — ${escapeHtml(t("channels.haInstallUrl"))}</li>
            </ul>
          </details>
          <form id="ha-config" class="card">
            <label>${escapeHtml(t("channels.baseUrl"))}
              <input name="baseUrl" placeholder="http://homeassistant.local:8123" value="${escapeHtml(baseUrlValue)}" />
            </label>
            <label>${escapeHtml(t("channels.accessToken"))}
              <input name="accessToken" type="password" autocomplete="off" placeholder="${escapeHtml(t("channels.accessTokenKeep"))}" value="${escapeHtml(tokenValue)}" />
            </label>
            <p class="muted">${escapeHtml(t("channels.haAutoSaveHint"))}</p>
            <p id="ha-test-status" class="ha-test-status muted" role="status" aria-live="polite"></p>
            <div class="row">
              <button type="button" id="ha-test">${escapeHtml(t("channels.haTest"))}</button>
            </div>
          </form>
          ${haBind.html}`);
        wireTabs();
        haBind.wire(el);
        const tokenInput = el.querySelector('#ha-config input[name="accessToken"]');
        if (tokenInput && haConfigDraft.accessToken) {
          tokenInput.value = haConfigDraft.accessToken;
        }

        const setHaTestStatus = (message, kind = "") => {
          const statusEl = document.getElementById("ha-test-status");
          if (!statusEl) return;
          statusEl.textContent = message || "";
          statusEl.className = `ha-test-status${kind === "ok" ? " ok" : kind === "err" ? " err" : " muted"}`;
        };

        const syncHaDraftFromForm = () => {
          const form = document.getElementById("ha-config");
          if (!form) return;
          const fd = new FormData(form);
          haConfigDraft.baseUrl = String(fd.get("baseUrl") || "").trim().replace(/\/$/, "");
          const tok = String(fd.get("accessToken") || "");
          // Keep prior draft token when the field is left blank (keep-saved placeholder).
          if (tok.trim()) haConfigDraft.accessToken = tok.trim();
        };

        const refreshHaStatusLine = async () => {
          const line = document.getElementById("ha-status-line");
          if (!line) return;
          const [st, demo] = await Promise.all([
            rpc("home.getChannelStatus", { id: "homeassistant" }).catch(() => null),
            rpc("home.getDemoHaStatus").catch(() => null),
          ]);
          const r = st?.result || {};
          const bits = [
            r.ready ? t("channels.haStatusReady") : t("channels.haStatusNotReady"),
            r.enabled ? t("channels.haStatusEnabled") : t("channels.haStatusDisabled"),
            demo?.result?.running ? t("channels.haStatusDemoOn") : null,
          ].filter(Boolean);
          line.textContent = bits.join(" · ");
        };

        const persistHaConfig = async ({ quiet = false } = {}) => {
          syncHaDraftFromForm();
          const baseUrl = haConfigDraft.baseUrl;
          const token = haConfigDraft.accessToken;
          if (!baseUrl) {
            if (!quiet) setHaTestStatus(t("channels.haNeedUrl"), "err");
            return { ok: false, baseUrl: "" };
          }
          // Set demo on the fake-ha port; clear sticky demo when pointed at a real hub.
          const config = {
            baseUrl,
            demo: /(^|[/:])18123\/?$/.test(baseUrl) ? true : "",
          };
          const secrets = {};
          if (token) secrets.accessToken = token;
          const ans = await rpc("home.setChannelConfig", {
            id: "homeassistant",
            config,
            ...(Object.keys(secrets).length ? { secrets } : {}),
          });
          if (ans.error) {
            if (!quiet) setHaTestStatus(errMsg(ans) || t("channels.haDemoFailed"), "err");
            return { ok: false, baseUrl, token };
          }
          const en = await rpc("home.enableChannel", { id: "homeassistant" });
          if (en.error && !/already|enabled/i.test(errMsg(en) || "")) {
            if (!quiet) setHaTestStatus(errMsg(en) || t("channels.haDemoFailed"), "err");
            return { ok: false, baseUrl, token };
          }
          await refreshHaHomeChatReady();
          return { ok: true, baseUrl, token };
        };

        /** @returns {Promise<boolean|null>} true/false reachable; null if skipped */
        const probeHa = async (baseUrl, token) => {
          if (!baseUrl || !token) return null;
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 4000);
          try {
            const probe = await fetch(`${baseUrl}/api/`, {
              headers: { Authorization: `Bearer ${token}` },
              signal: ctrl.signal,
            });
            return probe.ok;
          } catch {
            return false;
          } finally {
            clearTimeout(timer);
          }
        };

        let haSaveTimer = 0;
        const scheduleHaAutoSave = () => {
          syncHaDraftFromForm();
          clearTimeout(haSaveTimer);
          haSaveTimer = setTimeout(async () => {
            if (!haConfigDraft.baseUrl) return;
            const saved = await persistHaConfig({ quiet: true });
            if (saved.ok) await refreshHaStatusLine();
          }, 600);
        };

        document.getElementById("ha-config")?.addEventListener("input", scheduleHaAutoSave);
        document.getElementById("ha-config")?.addEventListener("change", scheduleHaAutoSave);
        document.getElementById("ha-config")?.addEventListener("submit", (ev) => {
          ev.preventDefault();
        });

        document.getElementById("ha-test")?.addEventListener("click", async () => {
          const btn = document.getElementById("ha-test");
          const prevLabel = btn?.textContent || t("channels.haTest");
          if (btn) {
            btn.disabled = true;
            btn.textContent = t("channels.haTesting");
          }
          setHaTestStatus(t("channels.haTesting"));
          try {
            const saved = await persistHaConfig({ quiet: false });
            if (!saved.ok) return;
            let token = saved.token || haConfigDraft.accessToken;
            if (!token) {
              const demo = await rpc("home.getDemoHaStatus").catch(() => null);
              if (demo?.result?.running && demo.result?.token) token = demo.result.token;
            }
            if (!token) {
              setHaTestStatus(t("channels.haTestNeedToken"), "err");
              return;
            }
            const reachable = await probeHa(saved.baseUrl, token);
            if (reachable) setHaTestStatus(t("channels.haTestOk"), "ok");
            else setHaTestStatus(t("channels.haTestFail", { url: saved.baseUrl }), "err");
            await refreshHaStatusLine();
          } finally {
            if (btn) {
              btn.disabled = false;
              btn.textContent = prevLabel;
            }
          }
        });

        document.getElementById("ha-demo-open-panel")?.addEventListener("click", async () => {
          const st = await rpc("home.getDemoHaStatus").catch(() => null);
          const panelUrl = st?.result?.panelUrl;
          if (!panelUrl) {
            showToast(t("channels.haDemoNotRunning"), "err");
            return;
          }
          const opened = await openExternalUrl(panelUrl);
          if (opened === false) {
            showToast(t("channels.haDemoPanelOpenFailed", { url: panelUrl }), "err");
          }
        });

        document.getElementById("ha-demo-toggle")?.addEventListener("click", async () => {
          if (demoRunning) {
            const ans = await rpc("home.stopDemoHa", {});
            if (ans.error) {
              showToast(errMsg(ans) || t("channels.haDemoFailed"), "err");
              return;
            }
            showToast(t("channels.haDemoStopped"), "ok");
            await refreshHaHomeChatReady();
            await showView("homeassistant");
            return;
          }
          const aid = accountId();
          if (!aid) {
            showToast(t("profile.pick"), "err");
            return;
          }
          const ans = await rpc("home.startDemoHa", { accountId: aid }, { timeoutMs: 15_000 });
          if (ans.error) {
            const msg = errMsg(ans) || t("channels.haDemoFailed");
            const stale = /version_too_low/i.test(msg);
            showToast(stale ? t("channels.haDemoStaleDaemon") : msg, "err");
            return;
          }
          if (ans.result?.baseUrl) haConfigDraft.baseUrl = ans.result.baseUrl;
          if (ans.result?.token) haConfigDraft.accessToken = ans.result.token;
          const panelUrl = ans.result?.panelUrl;
          if (panelUrl) {
            const opened = await openExternalUrl(panelUrl);
            if (opened === false) {
              showToast(t("channels.haDemoPanelOpenFailed", { url: panelUrl }), "err");
            }
          }
          showToast(t("channels.haDemoStarted"), "ok");
          await refreshHaHomeChatReady();
          await showView("homeassistant");
        });
        return;
      }

      if (connectionsTab === "websearch") {
        const ans = await rpc("home.getWebSearchConfig", {}).catch(() => null);
        const cfg = ans?.result || {
          enabled: true,
          provider: "duckduckgo",
          hasApiKey: false,
          ready: true,
          fallback: "browser",
          unattendedBrowser: false,
          researchEnabled: false,
          digDepth: 3,
          extractBackend: "auto",
          serpBrowserEngine: "auto",
          oasisRuntime: "missing",
          oasisInstallHint: "",
        };
        const provider = cfg.provider || "duckduckgo";
        const needsKey = provider === "brave" || provider === "tavily";
        const browserPrimary = provider === "browser";
        const fallbackOn = cfg.fallback === "browser";
        const enginesVisible = browserPrimary || fallbackOn;
        const browserReady = cfg.oasisRuntime === "ready";
        const oasisHint = typeof cfg.oasisInstallHint === "string" ? cfg.oasisInstallHint : "";
        const researchOn = cfg.researchEnabled === true;
        const digDepth = Math.min(10, Math.max(1, Number(cfg.digDepth) || 3));
        const extractBackend =
          cfg.extractBackend === "oasis" || cfg.extractBackend === "fetch"
            ? cfg.extractBackend
            : "auto";
        const serpBrowserEngine =
          cfg.serpBrowserEngine === "oasis" ? "oasis" : "auto";
        const effectiveExtract = cfg.effectiveExtractBackend || "fetch";
        const effectiveSerp = cfg.effectiveSerpBrowserEngine || "";
        const engines = Array.isArray(cfg.browserEngines)
          ? cfg.browserEngines
          : ["bing", "google", "baidu"];
        const engOn = (id) => engines.includes(id);
        const readyBadge = cfg.ready
          ? `<span class="pill ok">${escapeHtml(t("webSearch.ready"))}</span>`
          : `<span class="pill warn">${escapeHtml(t("webSearch.notReady"))}</span>`;
        const browserBadge = browserReady
          ? `<span class="pill ok">${escapeHtml(t("webSearch.browserReady"))}</span>`
          : `<span class="pill warn">${escapeHtml(t("webSearch.browserMissing"))}</span>`;
        el.innerHTML = shell(`
          <p class="lede">${escapeHtml(t("webSearch.lede"))}</p>
          <div class="card-row" style="align-items:center;gap:0.75rem;margin-bottom:1rem">
            ${readyBadge}
            ${
              cfg.unavailableReason
                ? `<span class="muted">${escapeHtml(cfg.unavailableReason)}</span>`
                : ""
            }
          </div>
          <label class="field">
            <span>${escapeHtml(t("webSearch.enabled"))}</span>
            <input type="checkbox" id="websearch-enabled" ${cfg.enabled !== false ? "checked" : ""} />
          </label>
          <label class="field">
            <span>${escapeHtml(t("webSearch.provider"))}</span>
            <select id="websearch-provider">
              <option value="duckduckgo" ${provider === "duckduckgo" ? "selected" : ""}>${escapeHtml(t("webSearch.provider.duckduckgo"))}</option>
              <option value="brave" ${provider === "brave" ? "selected" : ""}>${escapeHtml(t("webSearch.provider.brave"))}</option>
              <option value="tavily" ${provider === "tavily" ? "selected" : ""}>${escapeHtml(t("webSearch.provider.tavily"))}</option>
              <option value="browser" ${provider === "browser" ? "selected" : ""}>${escapeHtml(t("webSearch.provider.browser"))}</option>
            </select>
          </label>
          <label class="field" id="websearch-key-wrap" style="${needsKey ? "" : "display:none"}">
            <span>${escapeHtml(t("webSearch.apiKey"))}${cfg.hasApiKey ? ` (${escapeHtml(t("webSearch.keySet"))})` : ""}</span>
            <input type="password" id="websearch-api-key" autocomplete="off" placeholder="${escapeHtml(t("webSearch.apiKeyPlaceholder"))}" />
          </label>
          <label class="field" id="websearch-fallback-wrap" style="${browserPrimary ? "display:none" : ""}">
            <span>${escapeHtml(t("webSearch.browserFallback"))}</span>
            <input type="checkbox" id="websearch-fallback" ${fallbackOn ? "checked" : ""} />
          </label>
          <div class="card-row" style="align-items:center;gap:0.75rem;margin:0.5rem 0">
            ${browserBadge}
            <span class="muted">${escapeHtml(
              browserPrimary ? t("webSearch.browserPrimaryHint") : t("webSearch.browserFallbackHint"),
            )}</span>
          </div>
          <fieldset id="websearch-engines" class="field" style="border:none;padding:0;margin:0.5rem 0;${
            enginesVisible ? "" : "opacity:0.55"
          }">
            <legend class="muted" style="padding:0;margin:0 0 0.35rem">${escapeHtml(t("webSearch.engines"))}</legend>
            <p class="muted" style="margin:0 0 0.5rem">${escapeHtml(t("webSearch.enginesHint"))}</p>
            <label class="field" style="flex-direction:row;align-items:center;gap:0.5rem">
              <input type="checkbox" id="websearch-eng-bing" data-engine="bing" ${engOn("bing") ? "checked" : ""} />
              <span>${escapeHtml(t("webSearch.engine.bing"))}</span>
            </label>
            <label class="field" style="flex-direction:row;align-items:center;gap:0.5rem">
              <input type="checkbox" id="websearch-eng-google" data-engine="google" ${engOn("google") ? "checked" : ""} />
              <span>${escapeHtml(t("webSearch.engine.google"))}</span>
            </label>
            <label class="field" style="flex-direction:row;align-items:center;gap:0.5rem">
              <input type="checkbox" id="websearch-eng-baidu" data-engine="baidu" ${engOn("baidu") ? "checked" : ""} />
              <span>${escapeHtml(t("webSearch.engine.baidu"))}</span>
            </label>
          </fieldset>
          <label class="field">
            <span>${escapeHtml(t("webSearch.unattendedBrowser"))}</span>
            <input type="checkbox" id="websearch-unattended-browser" ${cfg.unattendedBrowser === true ? "checked" : ""} />
          </label>
          <label class="field" id="websearch-serp-engine-wrap" style="${enginesVisible ? "" : "opacity:0.55"}">
            <span>${escapeHtml(t("webSearch.serpBrowserEngine"))}</span>
            <select id="websearch-serp-engine">
              <option value="auto" ${serpBrowserEngine === "auto" ? "selected" : ""}>${escapeHtml(t("webSearch.serpBrowserEngine.auto"))}</option>
              <option value="oasis" ${serpBrowserEngine === "oasis" ? "selected" : ""}>Oasis</option>
            </select>
          </label>
          <p class="muted">${escapeHtml(t("webSearch.serpBrowserEngineHint"))}${
            effectiveSerp
              ? ` — ${escapeHtml(t("webSearch.effectiveSerp"))}: ${escapeHtml(effectiveSerp)}`
              : ""
          }</p>
          <label class="field">
            <span>${escapeHtml(t("webSearch.researchEnabled"))}</span>
            <input type="checkbox" id="websearch-research" ${researchOn ? "checked" : ""} />
          </label>
          <p class="muted">${escapeHtml(t("webSearch.researchHint"))}</p>
          <label class="field" id="websearch-digdepth-wrap" style="${researchOn ? "" : "display:none"}">
            <span>${escapeHtml(t("webSearch.digDepth"))}</span>
            <input type="number" id="websearch-digdepth" min="1" max="10" value="${digDepth}" />
          </label>
          <label class="field">
            <span>${escapeHtml(t("webSearch.extractBackend"))}</span>
            <select id="websearch-extract-backend">
              <option value="auto" ${extractBackend === "auto" ? "selected" : ""}>${escapeHtml(t("webSearch.extractBackend.auto"))}</option>
              <option value="oasis" ${extractBackend === "oasis" ? "selected" : ""}>Oasis</option>
              <option value="fetch" ${extractBackend === "fetch" ? "selected" : ""}>${escapeHtml(t("webSearch.extractBackend.fetch"))}</option>
            </select>
          </label>
          <p class="muted">${escapeHtml(t("webSearch.extractBackendHint"))} — ${escapeHtml(t("webSearch.effectiveExtract"))}: ${escapeHtml(effectiveExtract)}</p>
          <p class="muted">${escapeHtml(t("webSearch.hint"))}</p>
          <div class="row-actions">
            <button type="button" class="primary" id="websearch-save">${escapeHtml(t("app.save"))}</button>
          </div>
        `);
        wireTabs();
        const syncKeyVisibility = () => {
          const p = document.getElementById("websearch-provider")?.value;
          const wrap = document.getElementById("websearch-key-wrap");
          if (wrap) wrap.style.display = p === "brave" || p === "tavily" ? "" : "none";
        };
        const syncInstallCard = () => {
          const enginesBox = document.getElementById("websearch-engines");
          const serpWrap = document.getElementById("websearch-serp-engine-wrap");
          const fallbackWrap = document.getElementById("websearch-fallback-wrap");
          const p = document.getElementById("websearch-provider")?.value;
          const wantPrimary = p === "browser";
          const wantFallback = !!document.getElementById("websearch-fallback")?.checked;
          const wantEngines = wantPrimary || wantFallback;
          if (fallbackWrap) fallbackWrap.style.display = wantPrimary ? "none" : "";
          if (enginesBox) enginesBox.style.opacity = wantEngines ? "" : "0.55";
          if (serpWrap) serpWrap.style.opacity = wantEngines ? "" : "0.55";
        };
        const syncResearch = () => {
          const on = !!document.getElementById("websearch-research")?.checked;
          const wrap = document.getElementById("websearch-digdepth-wrap");
          if (wrap) wrap.style.display = on ? "" : "none";
        };
        document.getElementById("websearch-provider")?.addEventListener("change", () => {
          syncKeyVisibility();
          syncInstallCard();
        });
        document.getElementById("websearch-fallback")?.addEventListener("change", () => {
          syncInstallCard();
        });
        document.getElementById("websearch-research")?.addEventListener("change", syncResearch);
        document
          .getElementById("websearch-serp-engine")
          ?.addEventListener("change", () => {
            syncInstallCard();
          });
        syncInstallCard();
        document.getElementById("websearch-save")?.addEventListener("click", async () => {
          const enabled = !!document.getElementById("websearch-enabled")?.checked;
          const nextProvider = document.getElementById("websearch-provider")?.value || "duckduckgo";
          const keyRaw = document.getElementById("websearch-api-key")?.value ?? "";
          const fallback = document.getElementById("websearch-fallback")?.checked
            ? "browser"
            : "none";
          const unattendedBrowser = !!document.getElementById("websearch-unattended-browser")
            ?.checked;
          const researchEnabled = !!document.getElementById("websearch-research")?.checked;
          let digDepth = Number(document.getElementById("websearch-digdepth")?.value);
          if (!Number.isFinite(digDepth)) digDepth = 3;
          digDepth = Math.min(10, Math.max(1, Math.floor(digDepth)));
          const extractRaw =
            document.getElementById("websearch-extract-backend")?.value || "auto";
          const nextExtract =
            extractRaw === "oasis" || extractRaw === "fetch" ? extractRaw : "auto";
          const serpRaw =
            document.getElementById("websearch-serp-engine")?.value || "auto";
          const nextSerp = serpRaw === "oasis" ? "oasis" : "auto";
          const browserEngines = ["bing", "google", "baidu"].filter(
            (id) => !!document.getElementById(`websearch-eng-${id}`)?.checked,
          );
          if (
            (fallback === "browser" || nextProvider === "browser") &&
            browserEngines.length === 0
          ) {
            showToast(t("webSearch.enginesRequired"), "err");
            return;
          }
          const params = {
            enabled,
            provider: nextProvider,
            // Browser-as-primary does not use the DDG→browser fallback toggle.
            fallback: nextProvider === "browser" ? "none" : fallback,
            unattendedBrowser,
            researchEnabled,
            digDepth,
            extractBackend: nextExtract,
            serpBrowserEngine: nextSerp,
            browserEngines: browserEngines.length ? browserEngines : ["bing", "google"],
          };
          if (keyRaw.trim()) params.apiKey = keyRaw.trim();
          const saved = await rpc("home.setWebSearchConfig", params);
          if (saved.error) {
            showToast(errMsg(saved) || t("webSearch.saveFailed"), "err");
            return;
          }
          showToast(t("app.saved"), "ok");
          await showView("connections");
        });
        return;
      }

      if (connectionsTab === "websessions") {
        const aid = accountId();
        if (!aid) {
          el.innerHTML = shell(`<p class="err">${escapeHtml(t("webSessions.needAccount"))}</p>`);
          wireTabs();
          return;
        }
        const ans = await rpc("home.getBrowserControlConfig", { accountId: aid });
        if (ans.error) {
          el.innerHTML = shell(`<p class="err">${escapeHtml(errMsg(ans) || t("webSessions.loadFailed"))}</p>`);
          wireTabs();
          return;
        }
        const cfg = ans.result || {};
        const sites = Array.isArray(cfg.webSessions) ? cfg.webSessions : [];
        const cards = sites.map((s) => {
          const sid = escapeHtml(String(s.id || ""));
          const label = escapeHtml(String(s.label || ""));
          const domains = Array.isArray(s.domains) ? s.domains.map(String) : [];
          const matched = Array.isArray(s.matchedDomains) ? s.matchedDomains.map(String) : [];
          const count = Number(s.cookieCount || 0);
          const status = count > 0
            ? t("webSessions.cookieCount").replace("{count}", String(count)).replace("{domains}", matched.join(", ") || "—")
            : t("webSessions.noCookies");
          return `<div class="card" data-web-session="${sid}" style="margin:0.75rem 0">
            <p><strong>${label}</strong>${s.custom === true ? ` <span class="pill">${escapeHtml(t("webSessions.customBadge"))}</span>` : ""}</p>
            <p class="muted">${escapeHtml(domains.join(", "))}</p>
            ${s.probeUrl ? `<p class="muted">${escapeHtml(String(s.probeUrl))}</p>` : ""}
            <p class="muted">${escapeHtml(status)}</p>
            <div class="row-actions">
              <button type="button" data-ws-chrome="${sid}">${escapeHtml(t("browserControl.cookieImportFromChrome"))}</button>
              <input type="file" data-ws-file="${sid}" accept=".json,.txt,application/json,text/plain" />
              <button type="button" data-ws-upload="${sid}">${escapeHtml(t("browserControl.cookieImportButton"))}</button>
              ${s.probeUrl ? `<button type="button" data-ws-test="${sid}">${escapeHtml(t("webSessions.test"))}</button>` : ""}
              ${s.custom === true ? `<button type="button" data-ws-edit="${sid}">${escapeHtml(t("webSessions.edit"))}</button>` : ""}
              ${s.custom === true ? `<button type="button" data-ws-remove="${sid}">${escapeHtml(t("webSessions.remove"))}</button>` : ""}
            </div>
          </div>`;
        }).join("");
        el.innerHTML = shell(`
          <p class="lede">${escapeHtml(t("webSessions.lede"))}</p>
          <p class="muted">${escapeHtml(t("browserControl.cookieImportHint"))}</p>
          <div class="card" style="margin:0.75rem 0">
            <p><strong>${escapeHtml(t("webSessions.customTitle"))}</strong></p>
            <label class="field"><span>${escapeHtml(t("webSessions.name"))}</span><input type="text" id="ws-name" /></label>
            <label class="field"><span>${escapeHtml(t("webSessions.domains"))}</span><input type="text" id="ws-domains" placeholder="crm.example.com, example.com" /></label>
            <p class="muted">${escapeHtml(t("webSessions.domainsHint"))}</p>
            <label class="field"><span>${escapeHtml(t("webSessions.probeUrl"))}</span><input type="text" id="ws-probe" placeholder="https://crm.example.com/" /></label>
            <div class="row-actions"><button type="button" class="primary" id="ws-add">${escapeHtml(t("webSessions.add"))}</button></div>
          </div>
          ${cards || `<p class="muted">${escapeHtml(t("webSessions.noCookies"))}</p>`}
        `);
        wireTabs();
        const siteById = new Map(sites.map((s) => [String(s.id), s]));
        const wsOk = (r, inlineMessage) => {
          if (r.error) {
            showToast(errMsg(r) || inlineMessage || t("webSessions.actionFailed"), "err");
            return false;
          }
          return true;
        };
        document.getElementById("ws-add")?.addEventListener("click", async () => {
          const label = document.getElementById("ws-name")?.value?.trim() || "";
          const domainsText = document.getElementById("ws-domains")?.value || "";
          const domains = domainsText.split(/[,\s]+/).map((d) => d.trim()).filter(Boolean);
          const probeUrl = document.getElementById("ws-probe")?.value?.trim() || "";
          if (!label || domains.length === 0) {
            showToast(t("webSessions.actionFailed"), "err");
            return;
          }
          const r = await rpc("home.setBrowserControlConfig", {
            accountId: aid,
            webSessionAdd: { label, domains, ...(probeUrl ? { probeUrl } : {}) },
          });
          if (!wsOk(r)) return;
          showToast(t("app.saved"), "ok");
          await showView("connections");
        });
        el.querySelectorAll("[data-ws-chrome]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const site = siteById.get(btn.getAttribute("data-ws-chrome") || "");
            if (!site) return;
            const r = await rpc("home.setBrowserControlConfig", {
              accountId: aid,
              chromeCookies: true,
              cookieDomains: site.domains,
            });
            if (!wsOk(r, t("browserControl.cookieImportFailed"))) return;
            showToast(t("webSessions.imported"), "ok");
            await showView("connections");
          });
        });
        el.querySelectorAll("[data-ws-upload]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const sid = btn.getAttribute("data-ws-upload") || "";
            const site = siteById.get(sid);
            if (!site) return;
            const card = btn.closest("[data-web-session]");
            const input = card?.querySelector("[data-ws-file]");
            const file = input?.files?.[0];
            if (!file) {
              showToast(t("webSessions.actionFailed"), "err");
              return;
            }
            const cookiesJson = await file.text();
            const r = await rpc("home.setBrowserControlConfig", {
              accountId: aid,
              cookiesJson,
              cookieDomains: site.domains,
            });
            if (!wsOk(r, t("browserControl.cookieImportFailed"))) return;
            showToast(t("webSessions.imported"), "ok");
            await showView("connections");
          });
        });
        el.querySelectorAll("[data-ws-test]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const sid = btn.getAttribute("data-ws-test") || "";
            const r = await rpc("home.setBrowserControlConfig", { accountId: aid, webSessionTestId: sid });
            if (!wsOk(r)) return;
            const tst = r.result?.webSessionTest || {};
            const key = tst.status === "likely_signed_in"
              ? "webSessions.testSignedIn"
              : tst.status === "login_wall"
                ? "webSessions.testLoginWall"
                : tst.status === "blocked"
                  ? "webSessions.testBlocked"
                  : tst.status === "unavailable"
                    ? "webSessions.testUnavailable"
                    : "webSessions.testError";
            showToast(t(key), tst.status === "likely_signed_in" ? "ok" : "err");
          });
        });
        el.querySelectorAll("[data-ws-edit]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const sid = btn.getAttribute("data-ws-edit") || "";
            const site = siteById.get(sid);
            if (!site) return;
            const fields = await promptForm({
              title: t("webSessions.edit"),
              fields: [
                { name: "label", label: t("webSessions.name"), value: String(site.label || "") },
                { name: "domains", label: t("webSessions.domains"), value: (site.domains || []).join(", ") },
                { name: "probeUrl", label: t("webSessions.probeUrl"), value: String(site.probeUrl || "") },
              ],
              okLabel: t("app.save"),
              cancelLabel: t("workflows.cancel"),
            });
            if (!fields) return;
            const label = String(fields.label || "").trim();
            const domains = String(fields.domains || "").split(/[,\s]+/).map((d) => d.trim()).filter(Boolean);
            const probeUrl = String(fields.probeUrl || "").trim();
            const r = await rpc("home.setBrowserControlConfig", {
              accountId: aid,
              webSessionEdit: { id: sid, label, domains, probeUrl },
            });
            if (!wsOk(r)) return;
            showToast(t("app.saved"), "ok");
            await showView("connections");
          });
        });
        el.querySelectorAll("[data-ws-remove]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const sid = btn.getAttribute("data-ws-remove") || "";
            const site = siteById.get(sid);
            if (!site) return;
            const ok = await confirmDialog({
              title: t("webSessions.remove"),
              body: t("webSessions.removeConfirm").replace("{name}", String(site.label || "")),
              okLabel: t("webSessions.remove"),
              cancelLabel: t("workflows.cancel"),
              danger: true,
            });
            if (!ok) return;
            const r = await rpc("home.setBrowserControlConfig", { accountId: aid, webSessionRemoveId: sid });
            if (!wsOk(r)) return;
            showToast(t("app.saved"), "ok");
            await showView("connections");
          });
        });
        return;
      }

      if (connectionsTab === "browser") {
        const cookieAccount = accountId();
        const [ans, rtAns] = await Promise.all([
          rpc("home.getBrowserControlConfig", cookieAccount ? { accountId: cookieAccount } : {}),
          rpc("home.getBrowserRuntimeStatus", {}).catch(() => null),
        ]);
        const rt = rtAns && !rtAns.error ? rtAns.result || {} : null;
        if (ans.error) {
          el.innerHTML = shell(`
            <p class="lede">${escapeHtml(t("browserControl.lede"))}</p>
            <p class="err">${escapeHtml(errMsg(ans) || t("browserControl.loadFailed"))}</p>
          `);
          wireTabs();
          return;
        }
        const cfg = ans?.result || {};
        const browserReady = cfg.oasisRuntime === "ready";
        const managedEngine =
          cfg.managedEngine === "oasis" ? "oasis" : "auto";
        const effectiveManaged = cfg.effectiveManagedEngine || "";
        const def = cfg.defaultProfile || "managed";
        const ackDone = cfg.elevatedAcknowledged === true;
        const readyBadge = cfg.ready
          ? `<span class="pill ok">${escapeHtml(t("browserControl.ready"))}</span>`
          : `<span class="pill warn">${escapeHtml(t("browserControl.notReady"))}</span>`;
        const runtimeBadge = browserReady
          ? `<span class="pill ok">${escapeHtml(t("webSearch.browserReady"))}</span>`
          : `<span class="pill warn">${escapeHtml(t("webSearch.browserMissing"))}</span>`;
        const personalBadge = cfg.personalReady
          ? `<span class="pill ok">${escapeHtml(t("browserControl.personalReady"))}</span>`
          : `<span class="pill warn">${escapeHtml(t("browserControl.personalNotReady"))}</span>`;
        const remoteBadge = cfg.remoteReady
          ? `<span class="pill ok">${escapeHtml(t("browserControl.remoteReady"))}</span>`
          : `<span class="pill warn">${escapeHtml(t("browserControl.remoteNotReady"))}</span>`;
        el.innerHTML = shell(`
          <p class="lede">${escapeHtml(t("browserControl.lede"))}</p>
          <div class="card-row" style="align-items:center;gap:0.75rem;margin-bottom:1rem;flex-wrap:wrap">
            ${readyBadge}
            ${runtimeBadge}
            ${personalBadge}
            ${remoteBadge}
            ${
              cfg.unavailableReason
                ? `<span class="muted">${escapeHtml(cfg.unavailableReason)}</span>`
                : ""
            }
          </div>
          <label class="field">
            <span>${escapeHtml(t("browserControl.enabled"))}</span>
            <input type="checkbox" id="browserctl-enabled" ${cfg.enabled === true ? "checked" : ""} />
          </label>
          <label class="field">
            <span>${escapeHtml(t("browserControl.unattended"))}</span>
            <input type="checkbox" id="browserctl-unattended" ${cfg.unattendedEnabled === true ? "checked" : ""} />
          </label>
          <label class="field">
            <span>${escapeHtml(t("browserControl.defaultProfile"))}</span>
            <select id="browserctl-default">
              <option value="managed" ${def === "managed" ? "selected" : ""}>${escapeHtml(t("browserControl.profileManaged"))}</option>
              <option value="personal" ${def === "personal" ? "selected" : ""}>${escapeHtml(t("browserControl.profilePersonal"))}</option>
              <option value="remote" ${def === "remote" ? "selected" : ""}>${escapeHtml(t("browserControl.profileRemote"))}</option>
            </select>
          </label>
          <label class="field">
            <span>${escapeHtml(t("browserControl.managedEngine"))}</span>
            <select id="browserctl-managed-engine">
              <option value="auto" ${managedEngine === "auto" ? "selected" : ""}>${escapeHtml(t("browserControl.managedEngine.auto"))}</option>
              <option value="oasis" ${managedEngine === "oasis" ? "selected" : ""}>Oasis</option>
            </select>
          </label>
          <p class="muted">${escapeHtml(t("browserControl.managedEngineHint"))}${
            effectiveManaged
              ? ` — ${escapeHtml(t("browserControl.effectiveManaged"))}: ${escapeHtml(effectiveManaged)}`
              : ""
          }</p>
          ${
            rt
              ? `<div class="card" style="margin:0.75rem 0">
            <p><strong>${escapeHtml(t("browserRuntime.title"))}</strong></p>
            <p class="muted">${escapeHtml(t("browserRuntime.bundled"))}: ${escapeHtml((rt.bundledCommit || "—").slice(0, 7))}
              · ${escapeHtml(t("browserRuntime.active"))}: ${escapeHtml(
                  rt.active?.harnessCommit ? rt.active.harnessCommit.slice(0, 7) : t("browserRuntime.bundledOnly"),
                )}</p>
            ${
              rt.updateAvailable
                ? `<p class="muted">${escapeHtml(t("browserRuntime.updateAvailable"))} ${escapeHtml(
                    (rt.latestCommit || "").slice(0, 7),
                  )}${rt.latestHarnessVersion ? ` (${escapeHtml(rt.latestHarnessVersion)})` : ""}</p>`
                : rt.checkError
                  ? `<p class="muted">${escapeHtml(rt.checkError)}</p>`
                  : ""
            }
            <div class="row-actions">
              <button type="button" id="browser-runtime-check">${escapeHtml(t("browserRuntime.check"))}</button>
              <button type="button" class="primary" id="browser-runtime-apply" ${rt.updateAvailable ? "" : "disabled"}>${escapeHtml(t("browserRuntime.apply"))}</button>
              <button type="button" id="browser-runtime-revert" ${rt.active ? "" : "disabled"}>${escapeHtml(t("browserRuntime.revert"))}</button>
            </div>
            <p class="muted">${escapeHtml(t("browserRuntime.restartHint"))}</p>
          </div>`
              : ""
          }
          <div class="card" style="margin:0.75rem 0">
            <p class="muted" style="margin:0 0 0.5rem">${escapeHtml(t("browserControl.elevatedWarn"))}</p>
            ${
              ackDone
                ? `<p class="muted" id="browserctl-ack-done">${escapeHtml(t("browserControl.acknowledged"))}</p>`
                : `<label class="field">
              <span>${escapeHtml(t("browserControl.acknowledge"))}</span>
              <input type="checkbox" id="browserctl-ack" />
            </label>`
            }
            <label class="field">
              <span>${escapeHtml(t("browserControl.personalEnabled"))}</span>
              <input type="checkbox" id="browserctl-personal" ${cfg.personalEnabled === true ? "checked" : ""} />
            </label>
            <label class="field">
              <span>${escapeHtml(t("browserControl.personalCdp"))}</span>
              <input type="text" id="browserctl-personal-cdp" value="${escapeHtml(cfg.personalCdpEndpoint || "http://127.0.0.1:9222")}" />
            </label>
            <label class="field">
              <span>${escapeHtml(t("browserControl.remoteEnabled"))}</span>
              <input type="checkbox" id="browserctl-remote" ${cfg.remoteEnabled === true ? "checked" : ""} />
            </label>
            <label class="field">
              <span>${escapeHtml(t("browserControl.remoteCdp"))}</span>
              <input type="text" id="browserctl-remote-url" value="${escapeHtml(cfg.remoteCdpUrl || "")}" placeholder="wss://…" />
            </label>
            <label class="field">
              <span>${escapeHtml(t("browserControl.remoteToken"))}${cfg.hasRemoteToken ? ` (${escapeHtml(t("browserControl.tokenSet"))})` : ""}</span>
              <input type="password" id="browserctl-remote-token" autocomplete="off" placeholder="${escapeHtml(t("browserControl.tokenPlaceholder"))}" />
            </label>
          </div>
          <p class="muted">${escapeHtml(t("browserControl.hint"))}</p>
          <div class="card" style="margin:0.75rem 0">
            <p><strong>${escapeHtml(t("browserControl.cookieImportTitle"))}</strong></p>
            <p class="muted">${escapeHtml(t("browserControl.cookieImportHint"))}</p>
            <p class="muted">${escapeHtml(
              typeof cfg.managedCookieCount === "number" && cfg.managedCookieCount > 0
                ? t("browserControl.cookieImportCurrent")
                    .replace("{count}", String(cfg.managedCookieCount))
                    .replace("{domains}", (cfg.managedCookieDomains || []).join(", ") || "—")
                : t("browserControl.cookieImportNone"),
            )}</p>
            <label class="field">
              <span>${escapeHtml(t("browserControl.cookieImportDomains"))}</span>
              <input type="text" id="browserctl-cookie-domains" placeholder="example.com, .example.org" />
            </label>
            <div class="row-actions">
              <button type="button" class="primary" id="browserctl-cookie-chrome">${escapeHtml(t("browserControl.cookieImportFromChrome"))}</button>
            </div>
            <p class="muted">${escapeHtml(t("browserControl.cookieImportFromChromeHint"))}</p>
            <label class="field">
              <span>${escapeHtml(t("browserControl.cookieImportFile"))}</span>
              <input type="file" id="browserctl-cookie-file" accept=".json,.txt,application/json,text/plain" />
            </label>
            <div class="row-actions">
              <button type="button" id="browserctl-cookie-import">${escapeHtml(t("browserControl.cookieImportButton"))}</button>
            </div>
            <p class="muted">${escapeHtml(t("browserControl.cookieImportSecurity"))}</p>
            <p class="muted">${escapeHtml(t("browserControl.cookieImportAllWarning"))}</p>
            <div class="row-actions">
              <button type="button" id="browserctl-cookie-clear">${escapeHtml(t("browserControl.cookieImportClear"))}</button>
            </div>
          </div>
          <div class="row-actions">
            <button type="button" class="primary" id="browserctl-save">${escapeHtml(t("app.save"))}</button>
          </div>
        `);
        wireTabs();
        document.getElementById("browserctl-cookie-clear")?.addEventListener("click", async () => {
          const aid = accountId();
          if (!aid) {
            showToast(t("browserControl.cookieImportFailed"), "err");
            return;
          }
          if (!window.confirm(t("browserControl.cookieImportClearConfirm"))) return;
          const cleared = await rpc("home.setBrowserControlConfig", {
            accountId: aid,
            clearManagedCookies: true,
          });
          if (cleared.error) {
            showToast(errMsg(cleared) || t("browserControl.cookieImportFailed"), "err");
            return;
          }
          showToast(t("browserControl.cookieImportClearDone"), "ok");
          await showView("connections");
        });
        document.getElementById("browserctl-cookie-chrome")?.addEventListener("click", async () => {
          const aid = accountId();
          if (!aid) {
            showToast(t("browserControl.cookieImportFailed"), "err");
            return;
          }
          const domainText = document.getElementById("browserctl-cookie-domains")?.value || "";
          const cookieDomains = domainText
            .split(/[,\s]+/)
            .map((d) => d.trim())
            .filter(Boolean);
          if (!window.confirm(t("browserControl.cookieImportFromChromeConfirm"))) return;
          const imported = await rpc("home.setBrowserControlConfig", {
            accountId: aid,
            chromeCookies: true,
            ...(cookieDomains.length ? { cookieDomains } : {}),
          });
          if (imported.error) {
            showToast(errMsg(imported) || t("browserControl.cookieImportFailed"), "err");
            return;
          }
          const result = imported.result || {};
          const imp = result.cookieImport || {};
          const msg = t("browserControl.cookieImportDone")
            .replace("{imported}", String(imp.imported ?? 0))
            .replace("{total}", String(imp.total ?? result.managedCookieCount ?? 0));
          showToast(msg, "ok");
          await showView("connections");
        });
        document.getElementById("browserctl-cookie-import")?.addEventListener("click", async () => {
          const aid = accountId();
          if (!aid) {
            showToast(t("browserControl.cookieImportFailed"), "err");
            return;
          }
          const inputEl = document.getElementById("browserctl-cookie-file");
          const file = inputEl && inputEl.files ? inputEl.files[0] : null;
          if (!file) {
            showToast(t("browserControl.cookieImportFailed"), "err");
            return;
          }
          if (file.size > 2 * 1024 * 1024) {
            showToast(t("browserControl.cookieImportFailed"), "err");
            return;
          }
          const cookiesJson = await file.text();
          const domainText = document.getElementById("browserctl-cookie-domains")?.value || "";
          const cookieDomains = domainText
            .split(/[,\s]+/)
            .map((d) => d.trim())
            .filter(Boolean);
          if (!window.confirm(t("browserControl.cookieImportConfirm"))) return;
          const imported = await rpc("home.setBrowserControlConfig", {
            accountId: aid,
            cookiesJson,
            ...(cookieDomains.length ? { cookieDomains } : {}),
          });
          if (imported.error) {
            showToast(errMsg(imported) || t("browserControl.cookieImportFailed"), "err");
            return;
          }
          const result = imported.result || {};
          const imp = result.cookieImport || {};
          const msg = t("browserControl.cookieImportDone")
            .replace("{imported}", String(imp.imported ?? 0))
            .replace("{total}", String(imp.total ?? result.managedCookieCount ?? 0));
          showToast(msg, "ok");
          await showView("connections");
        });
        document.getElementById("browser-runtime-check")?.addEventListener("click", async () => {
          const checked = await rpc("home.checkBrowserRuntimeUpdate", {});
          if (checked.error) {
            showToast(errMsg(checked) || t("browserRuntime.checkFailed"), "err");
            return;
          }
          await showView("connections");
        });
        document.getElementById("browser-runtime-apply")?.addEventListener("click", async () => {
          if (!window.confirm(t("browserRuntime.applyConfirm"))) return;
          const applied = await rpc("home.applyBrowserRuntimeUpdate", {});
          if (applied.error) {
            showToast(errMsg(applied) || t("browserRuntime.applyFailed"), "err");
            return;
          }
          showToast(t("browserRuntime.restartHint"), "ok");
          await showView("connections");
        });
        document.getElementById("browser-runtime-revert")?.addEventListener("click", async () => {
          if (!window.confirm(t("browserRuntime.revertConfirm"))) return;
          const reverted = await rpc("home.revertBrowserRuntime", {});
          if (reverted.error) {
            showToast(errMsg(reverted) || t("browserRuntime.revertFailed"), "err");
            return;
          }
          showToast(t("browserRuntime.restartHint"), "ok");
          await showView("connections");
        });
        document.getElementById("browserctl-save")?.addEventListener("click", async () => {
          const enabled = !!document.getElementById("browserctl-enabled")?.checked;
          const unattendedEnabled = !!document.getElementById("browserctl-unattended")?.checked;
          const defaultProfile = document.getElementById("browserctl-default")?.value || "managed";
          const managedRaw =
            document.getElementById("browserctl-managed-engine")?.value || "auto";
          const nextManaged = managedRaw === "oasis" ? "oasis" : "auto";
          const acknowledgeElevated = !!document.getElementById("browserctl-ack")?.checked;
          const personalEnabled = !!document.getElementById("browserctl-personal")?.checked;
          const personalCdpEndpoint = document.getElementById("browserctl-personal-cdp")?.value ?? "";
          const remoteEnabled = !!document.getElementById("browserctl-remote")?.checked;
          const remoteCdpUrl = document.getElementById("browserctl-remote-url")?.value ?? "";
          const remoteTokenRaw = document.getElementById("browserctl-remote-token")?.value ?? "";
          const patch = {
            enabled,
            unattendedEnabled,
            defaultProfile,
            managedEngine: nextManaged,
            personalEnabled,
            personalCdpEndpoint,
            remoteEnabled,
            remoteCdpUrl,
          };
          // Write-once ack — only send true when newly checked (already-acked has no checkbox).
          if (acknowledgeElevated) patch.acknowledgeElevated = true;
          if (remoteTokenRaw.length > 0) patch.remoteToken = remoteTokenRaw;
          const saved = await rpc("home.setBrowserControlConfig", patch);
          if (saved.error) {
            showToast(errMsg(saved) || t("browserControl.saveFailed"), "err");
            return;
          }
          showToast(t("app.saved"), "ok");
          await showView("connections");
        });
        return;
      }
    }

    if (id === "llm") {
      const tab = (tabId, labelKey) =>
        `<button type="button" role="tab" class="page-tab${llmTab === tabId ? " active" : ""}" data-llm-tab="${tabId}" aria-selected="${
          llmTab === tabId ? "true" : "false"
        }">${escapeHtml(t(labelKey))}</button>`;
      const tabsHtml = `<div class="page-tabs" role="tablist">
        ${tab("models", "nav.models")}
        ${tab("local", "nav.local")}
        ${tab("routing", "nav.routing")}
        ${tab("memory", "nav.memory")}
      </div>`;
      const shell = (panel) =>
        `<h2>${escapeHtml(t("nav.llm"))}</h2>${tabsHtml}<div class="page-tab-panel">${panel}</div>`;
      const wireTabs = () => {
        el.querySelectorAll("[data-llm-tab]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const next = btn.getAttribute("data-llm-tab");
            if (
              next !== "local" &&
              next !== "models" &&
              next !== "routing" &&
              next !== "memory"
            ) {
              return;
            }
            if (next === llmTab) return;
            llmTab = next;
            await showView("llm");
          });
        });
      };

      if (llmTab === "local") {
        let localStatus = {};
        let localErr = null;
        let strataStatus = {};
        let strataErr = null;
        try {
          const st = await rpc("home.getLocalEngineStatus", {});
          if (st.error) localErr = errMsg(st);
          else localStatus = st.result || {};
          noteLocalEngineChatSig(localStatus);
        } catch (e) {
          localErr = e instanceof Error ? e.message : String(e);
        }
        try {
          const ss = await rpc("home.getStrataStatus", {});
          if (ss.error) strataErr = errMsg(ss);
          else strataStatus = ss.result || {};
          if (strataStatus && typeof strataStatus === "object") {
            lastStrataFullStatus = { ...strataStatus };
            lastStrataChatSig = strataChatEngineSignature(strataStatus);
          }
        } catch (e) {
          strataErr = e instanceof Error ? e.message : String(e);
        }

        let placementFilter = "any";
        let ollamaModel = "";
        {
          const body = await listProvidersRpc(aid || "");
          if (!body.error) {
            placementFilter = body.result?.placementFilter || "any";
            const ollamaRec = (body.result?.providers || []).find((p) => p.id === "ollama");
            if (ollamaRec?.model) ollamaModel = String(ollamaRec.model);
          }
        }

        const localMode = localStatus.mode || "off";
        const healthy = localStatus.healthy === true;
        const ggufs = Array.isArray(localStatus.modelsOnDisk) ? localStatus.modelsOnDisk : [];
        const engineOn = localStatus.enabled === true && localMode !== "off";
        const spawnOn = engineOn && localMode === "spawn";
        const ollamaOn = engineOn && localMode === "ollama";
        const activeLocalId =
          localMode === "ollama" ? "ollama" : spawnOn ? "envoyhome-local" : "";
        const activeModelFile =
          typeof localStatus.activeModelFile === "string" ? localStatus.activeModelFile : "";
        const ollamaModels = Array.isArray(localStatus.modelIds) ? localStatus.modelIds : [];
        const strataOn = strataStatus.providerSelected === true;
        const strataBusy = strataStatus.operationInProgress === true;
        const strataAwaitingStart = strataServingAwaitingSelect(strataStatus);
        const nothingLocalSelected = !spawnOn && !ollamaOn && !strataOn;
        const spawnSectionActive = spawnOn;
        const ollamaSectionActive = ollamaOn && !strataOn;
        const strataSectionActive = strataOn || (nothingLocalSelected && !strataBusy);
        const strataSetupOpen =
          Boolean(strataStatus.cliInstalled) && !strataOn && !ollamaOn;
        const strataDetailsOpen =
          strataBusy ||
          strataOn ||
          strataSetupOpen ||
          strataAwaitingStart ||
          nothingLocalSelected;
        const spawnDetailsOpen = spawnOn && !strataBusy;
        const ollamaDetailsOpen = ollamaOn && !strataBusy;

        const formatApprox = (bytes) => {
          const n = Number(bytes);
          if (!Number.isFinite(n) || n <= 0) return "";
          const gb = n / (1024 * 1024 * 1024);
          if (gb >= 1) return `${Math.round(gb * 10) / 10} GB`;
          return `${Math.round(n / (1024 * 1024))} MB`;
        };
        const rec = localStatus.recommendation;
        const recPrimary = rec?.primary;
        const recAlso = Array.isArray(rec?.also) ? rec.also : [];
        const useOrActiveBtn = (fileName) => {
          if (!fileName) return "";
          if (activeModelFile && activeModelFile === fileName) {
            return `<span class="status-pill ok">${escapeHtml(t("models.activeModel"))}</span>`;
          }
          return `<button type="button" data-use-model="${escapeHtml(fileName)}">${escapeHtml(t("models.startModel"))}</button>`;
        };
        for (const job of Array.isArray(localStatus.downloads) ? localStatus.downloads : []) {
          rememberDownloadJob(job);
        }

        const renderRecRow = (m, primary) => {
          if (!m?.id) return "";
          const size = formatApprox(m.approxBytes);
          const installed = m.installed === true;
          const fileName = typeof m.fileName === "string" ? m.fileName : "";
          const job = downloadJobFor(fileName, m.id);
          const inFlight =
            job &&
            (job.status === "downloading" || job.status === "paused" || job.status === "failed");
          return `<div class="le-rec-row${primary ? " primary" : ""}" data-model-id="${escapeHtml(m.id)}">
            <div class="le-rec-info">
              <div class="le-rec-title">
                <strong>${escapeHtml(m.label || m.id)}</strong>
                ${primary ? ` <span class="status-pill ok">${escapeHtml(t("models.recommended"))}</span>` : ""}
              </div>
              <div class="le-rec-meta muted">
                ${installed ? `<span>${escapeHtml(t("models.installed"))}</span>` : ""}
                ${size ? `<span>${escapeHtml(size)}</span>` : ""}
              </div>
              ${m.description ? `<div class="muted le-rec-desc">${escapeHtml(m.description)}</div>` : ""}
              <a class="muted le-rec-open" href="${escapeHtml(m.url || "#")}" target="_blank" rel="noopener">${escapeHtml(t("models.openUrl"))}</a>
              ${inFlight ? downloadProgressHtml(job) : ""}
            </div>
            <div class="le-rec-actions">
              ${
                installed
                  ? useOrActiveBtn(fileName)
                  : inFlight
                    ? ""
                    : `<button type="button" data-dl="${escapeHtml(m.id)}">${escapeHtml(t("models.download"))}</button>`
              }
            </div>
          </div>`;
        };
        if (localModelSubTab !== "recommended" && localModelSubTab !== "huggingface") {
          localModelSubTab = "recommended";
        }
        const hwLine = [rec?.hardwareSummary || localStatus.hardwareSummary, rec?.reason]
          .filter(Boolean)
          .join(" — ");
        const catalogRows = [
          ...(recPrimary ? [renderRecRow(recPrimary, true)] : []),
          ...recAlso.map((m) => renderRecRow(m, false)),
        ].filter(Boolean);
        const recHtml = catalogRows.length
          ? `<div class="le-rec" id="le-rec">
              <h4>${escapeHtml(t("models.hardwareRec"))}</h4>
              ${hwLine ? `<p class="muted le-rec-hw">${escapeHtml(hwLine)}</p>` : ""}
              <div class="le-rec-list">${catalogRows.join("")}</div>
            </div>`
          : `<p class="muted">${escapeHtml(t("models.noRecommendation"))}</p>`;
        const installedHtml =
          ggufs.length > 0
            ? `<div class="le-installed" id="le-installed">
                <h4>${escapeHtml(t("models.installedModels"))}</h4>
                <p class="muted le-installed-hint">${escapeHtml(t("models.installedHint"))}</p>
                <ul class="le-gguf-list">${ggufs
                  .map((n) => {
                    const isActive = activeModelFile === n;
                    return `<li class="le-gguf-row${isActive ? " active" : ""}">
                      <code>${escapeHtml(n)}</code>
                      <div class="row">${useOrActiveBtn(n)}</div>
                    </li>`;
                  })
                  .join("")}</ul>
              </div>`
            : "";
        const formatHfCount = (n) => {
          const v = Number(n);
          if (!Number.isFinite(v) || v < 0) return "";
          if (v >= 1_000_000) return `${Math.round((v / 1_000_000) * 10) / 10}M`;
          if (v >= 1_000) return `${Math.round((v / 1_000) * 10) / 10}k`;
          return String(Math.round(v));
        };
        const hfBrowseHtml = `<div class="le-hf" id="le-hf">
              <p class="muted le-hf-hint">${escapeHtml(t("models.hfBrowseHint"))}</p>
              <div id="le-hf-active-dls" class="le-hf-active-dls" hidden></div>
              <div class="row le-hf-search-row">
                <input type="search" id="le-hf-query" placeholder="${escapeHtml(t("models.hfSearchPlaceholder"))}" autocomplete="off" />
                <button type="button" id="le-hf-search">${escapeHtml(t("models.hfSearch"))}</button>
              </div>
              <div class="le-hf-quick row wrap" id="le-hf-quick">
                <span class="muted le-hf-quick-label">${escapeHtml(t("models.hfQuickLabel"))}</span>
                <button type="button" class="secondary le-hf-quick-btn" data-hf-preset-q="Qwen3.8-4B GGUF">${escapeHtml(t("models.hfQuickQwen384b"))}</button>
                <button type="button" class="secondary le-hf-quick-btn" data-hf-preset-q="Qwen3.8-27B GGUF">${escapeHtml(t("models.hfQuickQwen3827b"))}</button>
                <button type="button" class="secondary le-hf-quick-btn" data-hf-preset-q="Qwen3-4B-Instruct GGUF">${escapeHtml(t("models.hfQuickQwen34b"))}</button>
                <button type="button" class="secondary le-hf-quick-btn" data-hf-preset-q="Qwen3.5 GGUF">${escapeHtml(t("models.hfQuickQwen35"))}</button>
              </div>
              <div id="le-hf-results" class="le-hf-results"></div>
              <div class="le-hf-url-block">
                <label for="le-hf-url">${escapeHtml(t("models.hfPasteUrl"))}</label>
                <div class="row le-hf-url-row">
                  <input type="url" id="le-hf-url" placeholder="${escapeHtml(t("models.hfUrlPlaceholder"))}" autocomplete="off" />
                  <button type="button" id="le-hf-url-dl">${escapeHtml(t("models.download"))}</button>
                </div>
                <div id="le-hf-url-dl-progress" class="le-hf-url-dl-progress"></div>
              </div>
            </div>`;
        const spawnStatusLabel = spawnOn
          ? healthy
            ? t("models.statusSpawnOn")
            : t("models.statusSpawnUnhealthy")
          : t("models.statusOff");
        const ollamaStatusLabel = ollamaOn
          ? healthy
            ? t("models.statusOllamaOn")
            : t("models.statusOllamaUnhealthy")
          : t("models.statusOff");
        const activeLine =
          spawnOn && healthy && activeModelFile
            ? `<p class="muted le-active-line">${escapeHtml(
                t("models.usingModel", { file: activeModelFile }),
              )}</p>`
            : "";
        const routingModeLabel =
          placementFilter === "local"
            ? t("models.poolLocal")
            : placementFilter === "cloud"
              ? t("models.poolCloud")
              : t("models.poolAny");
        const ollamaModelOpts = ollamaModels
          .map(
            (m) =>
              `<option value="${escapeHtml(m)}" ${m === ollamaModel ? "selected" : ""}>${escapeHtml(m)}</option>`,
          )
          .join("");
        const leSub = (id, label) =>
          `<button type="button" role="tab" class="page-tab${localModelSubTab === id ? " active" : ""}" data-le-subtab="${id}" aria-selected="${
            localModelSubTab === id ? "true" : "false"
          }">${escapeHtml(label)}</button>`;
        const lePanel = (id, body) =>
          `<div class="le-subpanel" data-le-panel="${id}"${localModelSubTab === id ? "" : " hidden"}>${body}</div>`;

        el.innerHTML = shell(`
          <p class="muted le-lede">${escapeHtml(t("models.localHint"))}</p>
          <p class="muted le-routing-banner">${escapeHtml(
            t("models.localRoutingContext", { mode: routingModeLabel }),
          )}${
            placementFilter === "cloud"
              ? ` ${escapeHtml(t("models.poolCloudOnlyShort"))}`
              : ""
          }</p>
          ${localErr ? `<p class="le-error">${escapeHtml(localErr)}</p>` : ""}

          <details class="card le-section${
            strataSectionActive || strataBusy ? " le-section--active" : ""
          }${nothingLocalSelected ? "" : " le-section--optional"}" id="le-strata-card" data-le-engine="strata"${strataDetailsOpen ? " open" : ""}>
            <summary class="le-section-head le-section-summary">
              <div class="le-section-titles">
                <h3>${escapeHtml(t("models.engineStrata"))}${
                  nothingLocalSelected
                    ? ""
                    : !strataOn && !strataBusy
                      ? ` <span class="muted le-optional-tag">${escapeHtml(t("models.engineOptional"))}</span>`
                      : ""
                }</h3>
                <p class="muted">${escapeHtml(t("models.engineStrataDesc"))}</p>
              </div>
              ${
                strataSummaryInUse(strataStatus)
                  ? `<span class="status-pill ok">${escapeHtml(t("models.engineInUse"))}</span>`
                  : strataBusy
                    ? `<span class="status-pill">${escapeHtml(strataStatusPillText(strataStatus))}</span>`
                    : nothingLocalSelected
                      ? `<span class="status-pill ok">${escapeHtml(t("models.engineDefault"))}</span>`
                      : ""
              }
            </summary>
            <div class="le-strata-body">
              <p class="muted le-hint">${escapeHtml(t("models.strataHintShort"))}</p>
              ${
                strataErr
                  ? `<p class="le-error">${escapeHtml(strataErr)}</p>`
                  : ""
              }
              ${
                strataStatus.lastError?.message
                  ? `<p class="le-error" id="le-strata-last-error">${escapeHtml(
                      t("models.strataLastError", {
                        error: String(strataStatus.lastError.message),
                      }),
                    )}</p>`
                  : ""
              }
              ${(() => {
                const accessHint = /repair-access|Permission denied|Errno 13|strata_not_writable|not allowed to open|\.local\/share\/strata|strata-xdg/i.test(
                  String(strataStatus.lastError?.message || strataErr || ""),
                );
                return accessHint
                  ? `<p class="muted le-hint">${escapeHtml(t("models.strataAccessHint"))}</p>`
                  : "";
              })()}
              <div class="le-status">
                <div class="le-status-pills">
                  <span class="status-pill ${
                    strataStatus.phase === "error" || strataStatus.borrowed
                      ? "bad"
                      : strataStatus.running
                        ? strataStatus.sleeping
                          ? ""
                          : "ok"
                        : ""
                  }">${escapeHtml(strataStatusPillText(strataStatus))}</span>
                  ${
                    strataStatus.borrowed
                      ? `<span class="status-pill bad">${escapeHtml(t("models.strataBorrowed"))}</span>`
                      : ""
                  }
                </div>
                <div class="le-status-actions">
                  ${
                    strataStatus.operationInProgress
                      ? `<button type="button" class="secondary" id="le-strata-cancel" data-strata-cancel>${escapeHtml(t("models.strataCancel"))}</button>`
                      : ""
                  }
                  ${
                    !strataStatus.operationInProgress &&
                    /repair-access|Permission denied|Errno 13|strata_not_writable|not allowed to open|\.local\/share\/strata/i.test(
                      String(strataStatus.lastError?.message || strataErr || ""),
                    )
                      ? `<button type="button" id="le-strata-repair">${escapeHtml(t("models.strataRepairAccess"))}</button>`
                      : ""
                  }
                  ${
                    `<button type="button" id="le-strata-install"${
                      strataInstallVisible(strataStatus) ? "" : " hidden"
                    }>${escapeHtml(t("models.strataInstall"))}</button>`
                  }
                  <button type="button" id="le-strata-start"${
                    strataStartVisible(strataStatus) ? "" : " hidden"
                  }>${escapeHtml(t("models.strataStart"))}</button>
                  <button type="button" class="secondary" id="le-strata-stop"${
                    strataStopVisible(strataStatus) ? "" : " hidden"
                  }>${escapeHtml(t("models.strataStop"))}</button>
                  <button type="button" class="secondary" id="le-strata-uninstall"${
                    strataUninstallVisible(strataStatus) ? "" : " hidden"
                  }>${escapeHtml(t("models.strataUninstall"))}</button>
                </div>
              </div>
              <p class="muted le-hint" id="le-strata-action-hint"${
                strataActionHintText(strataStatus) ? "" : " hidden"
              }>${escapeHtml(strataActionHintText(strataStatus))}</p>
              ${
                strataStatus.hardwareSummary
                  ? `<p class="muted le-hint">${escapeHtml(strataStatus.hardwareSummary)}</p>`
                  : ""
              }
              <label class="le-hint" for="le-strata-region">${escapeHtml(t("models.strataDownloadRegion"))}
                <select id="le-strata-region">
                  <option value="auto"${
                    (strataStatus.downloadRegion || "auto") === "auto" ? " selected" : ""
                  }>${escapeHtml(t("models.strataDownloadRegionAuto"))}</option>
                  <option value="cn"${
                    strataStatus.downloadRegion === "cn" ? " selected" : ""
                  }>${escapeHtml(t("models.strataDownloadRegionCn"))}</option>
                  <option value="global"${
                    strataStatus.downloadRegion === "global" ? " selected" : ""
                  }>${escapeHtml(t("models.strataDownloadRegionGlobal"))}</option>
                </select>
              </label>
              <p class="muted le-hint">${escapeHtml(
                t("models.strataDownloadRegionEffective", {
                  region:
                    strataStatus.downloadRegionEffective === "cn"
                      ? t("models.strataDownloadRegionCn")
                      : t("models.strataDownloadRegionGlobal"),
                }),
              )}</p>
              ${(() => {
                // Adapt Mesh StrataSettingsCard: fit-first picker; does-not-fit
                // collapsed behind "show too big"; fit badge is a warning, not a block.
                const catalog = Array.isArray(strataStatus.catalog)
                  ? strataStatus.catalog
                  : [];
                if (!catalog.length) return "";
                const fitRank = (f) =>
                  f === "fits" ? 0 : f === "tight" ? 1 : 2;
                const sorted = [...catalog].sort(
                  (a, b) => fitRank(a.fit) - fitRank(b.fit),
                );
                let fitsRows = sorted.filter((e) => e.fit !== "does-not-fit");
                let tooBigRows = sorted.filter((e) => e.fit === "does-not-fit");
                // Keep the downloading pack visible even if it lives under "too big".
                const busyFamilyId =
                  strataBusy &&
                  (strataStatus.phase === "downloading-model" ||
                    strataStatus.phase === "starting") &&
                  typeof strataStatus.activeFamilyId === "string"
                    ? strataStatus.activeFamilyId
                    : "";
                if (busyFamilyId && !strataShowTooBig) {
                  const hiddenBusy = tooBigRows.find((e) => e.id === busyFamilyId);
                  if (hiddenBusy) {
                    fitsRows = [...fitsRows, hiddenBusy];
                    tooBigRows = tooBigRows.filter((e) => e.id !== busyFamilyId);
                  }
                }
                const renderStrataFamily = (entry) => {
                  const fit = entry.fit || "does-not-fit";
                  const size =
                    typeof entry.approxBytes === "number"
                      ? formatApprox(entry.approxBytes)
                      : "";
                  const isInstalled = entry.installed === true;
                  const isPartial = entry.packState === "partial";
                  const isActive = strataStatus.activeFamilyId === entry.id;
                  const downloadingThis = busyFamilyId === entry.id;
                  return `<div class="le-rec-row${
                    downloadingThis ? " le-rec-row--busy" : ""
                  }" data-strata-family="${escapeHtml(entry.id)}" data-strata-fit="${escapeHtml(fit)}" data-strata-installed="${
                    isInstalled ? "1" : "0"
                  }">
                    <div class="le-rec-info">
                      <div class="le-rec-title"><strong>${escapeHtml(entry.label || entry.id)}</strong>
                        ${size ? `<span class="muted"> · ${escapeHtml(t("models.strataApproxSize", { size }))}</span>` : ""}
                        <span class="muted"> · ${escapeHtml(t(`models.strataFit.${fit}`))}</span>
                        ${
                          isPartial
                            ? ` <span class="status-pill bad">${escapeHtml(t("models.strataPartialBadge"))}</span>`
                            : isInstalled
                              ? ` <span class="status-pill">${escapeHtml(t("models.strataOnDiskBadge"))}</span>`
                              : ""
                        }
                        ${isActive ? ` <span class="status-pill ok">${escapeHtml(t("models.strataActiveBadge"))}</span>` : ""}
                      </div>
                      ${entry.description ? `<div class="muted le-rec-desc">${escapeHtml(entry.description)}</div>` : ""}
                      ${downloadingThis ? strataPackProgressHtml(strataStatus) : ""}
                    </div>
                    <div class="le-rec-actions">
                      ${
                        downloadingThis || !strataStatus.cliInstalled
                          ? ""
                          : !strataStatus.operationInProgress
                            ? `${
                                !isInstalled
                                  ? `<button type="button" data-strata-dl="${escapeHtml(entry.id)}">${escapeHtml(t("models.strataDownload"))}</button>`
                                  : ""
                              }${
                                isInstalled && !isActive
                                  ? `<button type="button" data-strata-use="${escapeHtml(entry.id)}">${escapeHtml(t("models.strataUsePack"))}</button>`
                                  : ""
                              }${
                                isInstalled
                                  ? `<button type="button" class="secondary" data-strata-remove="${escapeHtml(entry.id)}">${escapeHtml(t("models.strataRemovePack"))}</button>`
                                  : ""
                              }`
                            : ""
                      }
                    </div>
                  </div>`;
                };
                return `<div class="le-rec" id="le-strata-catalog">
                  <h4>${escapeHtml(t("models.strataCatalog"))}</h4>
                  <p class="muted le-hint">${escapeHtml(t("models.strataCatalogHint"))}</p>
                  <div class="le-rec-list">${fitsRows.map(renderStrataFamily).join("")}</div>
                  ${
                    tooBigRows.length
                      ? `<label class="le-hint" id="le-strata-show-too-big-label">
                          <input type="checkbox" id="le-strata-show-too-big"${
                            strataShowTooBig ? " checked" : ""
                          } />
                          ${escapeHtml(t("models.strataTooBigShow"))}
                        </label>
                        ${
                          strataShowTooBig
                            ? `<div class="le-rec-list" id="le-strata-too-big">${tooBigRows
                                .map(renderStrataFamily)
                                .join("")}</div>`
                            : ""
                        }`
                      : ""
                  }
                </div>`;
              })()}
              <div id="le-msg-strata" class="le-section-msg"></div>
            </div>
          </details>

          <details class="card le-section le-section--optional${
            spawnSectionActive ? " le-section--active" : ""
          }" id="local-engine-card" data-le-engine="spawn"${spawnDetailsOpen ? " open" : ""}>
            <summary class="le-section-head le-section-summary">
              <div class="le-section-titles">
                <h3>${escapeHtml(t("models.engineSpawn"))}${
                  spawnOn
                    ? ""
                    : ` <span class="muted le-optional-tag">${escapeHtml(t("models.engineOptional"))}</span>`
                }</h3>
                <p class="muted">${escapeHtml(t("models.engineSpawnDesc"))}</p>
              </div>
              ${
                spawnOn
                  ? `<span class="status-pill ok">${escapeHtml(t("models.engineInUse"))}</span>`
                  : `<span class="status-pill">${escapeHtml(spawnStatusLabel)}</span>`
              }
            </summary>
            <div class="le-spawn-body">
            <div class="le-status">
              <div class="le-status-pills">
                <span class="status-pill ${spawnOn ? (healthy ? "ok" : "bad") : ""}">${escapeHtml(spawnStatusLabel)}</span>
              </div>
              <div class="le-status-actions">
                ${
                  spawnOn
                    ? `<button type="button" class="secondary" id="le-disable">${escapeHtml(t("models.disable"))}</button>`
                    : `<button type="button" id="le-enable">${escapeHtml(t("models.startLocal"))}</button>`
                }
                <button type="button" id="le-test" ${spawnOn ? "" : "disabled"}>${escapeHtml(t("models.testLocal"))}</button>
              </div>
            </div>
            ${activeLine}
            <p class="muted le-hint">${escapeHtml(
              t("models.runtimeStatus", {
                runtime: localStatus.runtimeInstalled
                  ? t("models.installed")
                  : t("models.notInstalled"),
              }),
            )}</p>
            ${
              strataOn || strataBusy
                ? `<p class="muted le-hint">${escapeHtml(t("models.engineOtherActive", { other: t("models.engineStrata") }))}</p>`
                : ollamaOn
                  ? `<p class="muted le-hint">${escapeHtml(t("models.engineOtherActive", { other: t("models.engineOllama") }))}</p>`
                  : !spawnOn && localStatus.hint
                    ? `<p class="muted le-hint">${escapeHtml(localStatus.hint)}</p>`
                    : ""
            }
            <div id="le-msg-spawn" class="le-section-msg"></div>
            <h4 class="le-models-heading">${escapeHtml(t("models.leModels"))}</h4>
            <div class="page-tabs le-subtabs" role="tablist" aria-label="${escapeHtml(t("models.leModels"))}">
              ${leSub("recommended", t("models.leTabRecommended"))}
              ${leSub("huggingface", t("models.leTabHf"))}
            </div>
            ${lePanel("recommended", `${recHtml}${installedHtml}`)}
            ${lePanel("huggingface", hfBrowseHtml)}
            </div>
          </details>

          <details class="card le-section le-section--optional${ollamaSectionActive ? " le-section--active" : ""}" id="le-ollama-card" data-le-engine="ollama"${ollamaDetailsOpen ? " open" : ""}>
            <summary class="le-section-head le-section-summary">
              <div class="le-section-titles">
                <h3>${escapeHtml(t("models.engineOllama"))} <span class="muted le-optional-tag">${escapeHtml(t("models.engineOptional"))}</span></h3>
                <p class="muted">${escapeHtml(t("models.engineOllamaDesc"))}</p>
              </div>
              ${
                ollamaOn
                  ? `<span class="status-pill ok">${escapeHtml(t("models.engineInUse"))}</span>`
                  : ""
              }
            </summary>
            <div class="le-ollama-body">
              <div class="le-status">
                <div class="le-status-pills">
                  <span class="status-pill ${ollamaOn ? (healthy ? "ok" : "bad") : ""}">${escapeHtml(ollamaStatusLabel)}</span>
                </div>
                <div class="le-status-actions">
                  ${
                    ollamaOn
                      ? `<button type="button" class="secondary" id="le-disable-ollama">${escapeHtml(t("models.disable"))}</button>`
                      : `<button type="button" id="le-ollama">${escapeHtml(t("models.connectOllama"))}</button>`
                  }
                  <button type="button" id="le-test-ollama" ${ollamaOn ? "" : "disabled"}>${escapeHtml(t("models.testLocal"))}</button>
                </div>
              </div>
              <p class="muted le-hint">${escapeHtml(t("models.ollamaHint"))}</p>
              ${
                strataOn
                  ? `<p class="muted le-hint">${escapeHtml(t("models.engineOtherActive", { other: t("models.engineStrata") }))}</p>`
                  : spawnOn
                    ? `<p class="muted le-hint">${escapeHtml(t("models.engineOtherActive", { other: t("models.engineSpawn") }))}</p>`
                    : ""
              }
              ${
                ollamaOn && ollamaModel
                  ? `<p class="muted le-active-line">${escapeHtml(t("models.ollamaConnected", { model: ollamaModel }))}</p>`
                  : ""
              }
              ${
                ollamaOn && ollamaModels.length > 0
                  ? `<label class="le-ollama-model">${escapeHtml(t("models.ollamaPickModel"))}
                      <select id="le-ollama-model">${ollamaModelOpts}</select>
                    </label>`
                  : ollamaOn
                    ? `<p class="muted le-hint">${escapeHtml(t("models.ollamaNoModels"))}</p>`
                    : ""
              }
              <div id="le-msg-ollama" class="le-section-msg"></div>
            </div>
          </details>`);
        wireTabs();

        el.querySelectorAll("[data-le-subtab]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const next = btn.getAttribute("data-le-subtab");
            if (next !== "recommended" && next !== "huggingface") return;
            if (next === localModelSubTab) return;
            localModelSubTab = next;
            el.querySelectorAll("[data-le-subtab]").forEach((b) => {
              const on = b.getAttribute("data-le-subtab") === next;
              b.classList.toggle("active", on);
              b.setAttribute("aria-selected", on ? "true" : "false");
            });
            el.querySelectorAll("[data-le-panel]").forEach((panel) => {
              panel.hidden = panel.getAttribute("data-le-panel") !== next;
            });
          });
        });

        const leMsgSpawn = document.getElementById("le-msg-spawn");
        const leMsgOllama = document.getElementById("le-msg-ollama");
        const setLeBusy = (busy) => {
          el.querySelectorAll(".le-section button").forEach((b) => {
            if (b.hasAttribute("data-dl-stop") || b.hasAttribute("data-dl-resume")) return;
            if (busy) {
              // Remember fit/test disabled so we don't re-enable does-not-fit downloads.
              if (!b.hasAttribute("data-le-was-disabled")) {
                b.setAttribute("data-le-was-disabled", b.disabled ? "1" : "0");
              }
              b.classList.add("busy");
              b.disabled = true;
            } else {
              b.classList.remove("busy");
              const was = b.getAttribute("data-le-was-disabled");
              b.removeAttribute("data-le-was-disabled");
              if (was === "1") {
                b.disabled = true;
              } else if (b.id === "le-test") {
                b.disabled = !spawnOn;
              } else if (b.id === "le-test-ollama") {
                b.disabled = !ollamaOn;
              } else {
                b.disabled = false;
              }
            }
          });
        };
        const runLocalTest = async (providerId, box) => {
          if (!providerId) {
            if (box) {
              box.innerHTML = `<p class="le-error">${escapeHtml(t("models.testLocalOff"))}</p>`;
            }
            return;
          }
          setLeBusy(true);
          if (box) box.innerHTML = `<p class="muted">${escapeHtml(t("app.working"))}</p>`;
          try {
            const ans = await rpc("home.testProvider", { id: providerId }, { timeoutMs: 60_000 });
            if (ans.error) {
              if (box) {
                box.innerHTML = `<p class="le-error">${escapeHtml(errMsg(ans) || "failed")}</p>`;
              }
              return;
            }
            const r = ans.result || {};
            if (!r.ok) {
              if (box) {
                box.innerHTML = `<p class="le-error">${escapeHtml(
                  r.error || t("models.testLocalFail"),
                )}</p>`;
              }
              return;
            }
            if (box) {
              const latency =
                typeof r.latencyMs === "number" ? ` · ${Math.round(r.latencyMs)} ms` : "";
              box.innerHTML = `<p class="muted">${escapeHtml(
                t("models.testOk", { model: r.model ? ` · ${r.model}` : "" }),
              )}${escapeHtml(latency)}</p>`;
            }
          } catch (e) {
            if (box) {
              box.innerHTML = `<p class="le-error">${escapeHtml(
                e instanceof Error ? e.message : String(e),
              )}</p>`;
            }
          } finally {
            setLeBusy(false);
          }
        };
        const showLeResult = (ans, box) => {
          if (!box) return;
          if (ans?.error) {
            box.innerHTML = `<p class="le-error">${escapeHtml(errMsg(ans) || "failed")}</p>`;
          } else {
            const r = ans?.result || {};
            box.innerHTML = `<p class="muted">${escapeHtml(
              t("models.leOk", {
                mode: r.mode || "",
                health: r.healthy ? t("models.responding") : t("models.startingDown"),
              }),
            )} · <code>${escapeHtml(r.baseUrl || "")}</code></p>`;
          }
        };
        const runLocal = async (method, params, timeoutMs = 120_000, box = leMsgSpawn) => {
          const engineLabel =
            method === "home.enableOllama"
              ? t("models.engineOllama")
              : method === "home.enableLocalEngine"
                ? t("models.engineSpawn")
                : "";
          if (
            engineLabel &&
            !(await confirmLocalEngineBeforeStart(engineLabel))
          ) {
            return;
          }
          setLeBusy(true);
          if (box) box.innerHTML = `<p class="muted">${escapeHtml(t("app.working"))}</p>`;
          try {
            const ans = await rpc(
              method,
              { ...(aid ? { accountId: aid } : {}), ...params },
              { timeoutMs },
            );
            showLeResult(ans, box);
            if (!ans.error) {
              // enableLocalEngine is detached while runtime/model load (Adapt Mesh).
              // Ready timeout scales with GGUF size (up to ~10m) — poll until settled.
              let localReady = method === "home.enableOllama";
              if (method === "home.enableLocalEngine") {
                for (let i = 0; i < 600; i++) {
                  const st = await rpc("home.getLocalEngineStatus", {});
                  if (!st.result?.operationInProgress) {
                    // Failed spawn may leave enabled+spawn for retry — require healthy.
                    localReady =
                      st.result?.enabled === true &&
                      st.result?.mode === "spawn" &&
                      st.result?.healthy === true;
                    break;
                  }
                  await new Promise((r) => setTimeout(r, 1000));
                }
              } else if (method === "home.enableOllama") {
                localReady =
                  ans.result?.enabled !== false && ans.result?.healthy !== false;
              }
              try {
                const lst = await rpc("home.getLocalEngineStatus", {});
                if (lst.result) noteLocalEngineChatSig(lst.result);
              } catch {
                /* models tab badge */
              }
              if (isActiveLlmView()) await showView("local");
              if (engineLabel && localReady) {
                await notifyLocalEngineReady(engineLabel);
              }
            }
          } catch (e) {
            if (box) {
              box.innerHTML = `<p class="le-error">${escapeHtml(
                e instanceof Error ? e.message : String(e),
              )}</p>`;
            }
          } finally {
            setLeBusy(false);
          }
        };
        el.querySelectorAll("[data-dl]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const modelId = btn.getAttribute("data-dl");
            if (!modelId) return;
            btn.disabled = true;
            try {
              const ans = await rpc("home.downloadLocalModel", { modelId }, { timeoutMs: 30_000 });
              if (ans.error) {
                showLeResult(ans, leMsgSpawn);
                btn.disabled = false;
                return;
              }
              const r = ans.result || {};
              rememberDownloadJob({ ...r, modelId, status: r.status || "downloading" });
              if (r.status === "completed") {
                if (leMsgSpawn) {
                  leMsgSpawn.innerHTML = `<p class="muted">${escapeHtml(
                    t("models.downloaded", { file: r.fileName || modelId }),
                  )}</p>`;
                }
                if (isActiveLlmView()) await showView("local");
                return;
              }
              const row = btn.closest(".le-rec-row");
              const info = row?.querySelector(".le-rec-info");
              const job = downloadJobFor(r.fileName, modelId);
              if (info && job) {
                const existing = info.querySelector(".le-dl");
                const html = downloadProgressHtml(job);
                if (existing) existing.outerHTML = html;
                else info.insertAdjacentHTML("beforeend", html);
                const actions = row?.querySelector(".le-rec-actions");
                if (actions) actions.innerHTML = "";
                wireDownloadControls(row || el);
              }
              if (leMsgSpawn) {
                leMsgSpawn.innerHTML = `<p class="muted">${escapeHtml(
                  t("models.downloading", { id: modelId }),
                )}</p>`;
              }
            } catch (e) {
              btn.disabled = false;
              if (leMsgSpawn) {
                leMsgSpawn.innerHTML = `<p class="le-error">${escapeHtml(
                  e instanceof Error ? e.message : String(e),
                )}</p>`;
              }
            }
          });
        });
        wireDownloadControls(el);
        el.querySelectorAll("[data-use-model]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const fileName = btn.getAttribute("data-use-model");
            if (!fileName) return;
            if (engineOn && healthy && activeModelFile === fileName) {
              if (leMsgSpawn) {
                leMsgSpawn.innerHTML = `<p class="muted">${escapeHtml(
                  t("models.usingModel", { file: fileName }),
                )}</p>`;
              }
              return;
            }
            runLocal("home.enableLocalEngine", { prefer: "spawn", modelPath: fileName });
          });
        });
        const hfResults = document.getElementById("le-hf-results");
        const ggufFileNameFrom = (pathOrUrl) => {
          try {
            const raw = String(pathOrUrl || "");
            const path = raw.includes("://") ? new URL(raw).pathname : raw;
            const base = path.split("/").filter(Boolean).pop() || "";
            return decodeURIComponent(base);
          } catch {
            const parts = String(pathOrUrl || "").split("/");
            return parts[parts.length - 1] || "";
          }
        };
        const downloadHfUrl = async (url, anchorEl) => {
          const trimmed = (url || "").trim();
          if (!trimmed) {
            if (leMsgSpawn) {
              leMsgSpawn.innerHTML = `<p class="le-error">${escapeHtml(t("models.hfUrlRequired"))}</p>`;
            }
            return;
          }
          localModelSubTab = "huggingface";
          const btn = anchorEl?.matches?.("button")
            ? anchorEl
            : anchorEl?.querySelector?.("[data-hf-url]");
          if (btn) btn.disabled = true;
          try {
            const ans = await rpc(
              "home.downloadLocalModelUrl",
              { url: trimmed },
              { timeoutMs: 30_000 },
            );
            if (ans.error) {
              showLeResult(ans, leMsgSpawn);
              if (btn) btn.disabled = false;
              return;
            }
            const r = ans.result || {};
            rememberDownloadJob({ ...r, status: r.status || "downloading" });
            if (r.status === "completed") {
              if (leMsgSpawn) {
                leMsgSpawn.innerHTML = `<p class="muted">${escapeHtml(
                  t("models.downloaded", { file: r.fileName || trimmed }),
                )}</p>`;
              }
              syncHfActiveDownloads();
              return;
            }
            const job = downloadJobFor(r.fileName, undefined);
            const row = anchorEl?.closest?.(".le-hf-file-row");
            if (row && job) {
              const existing = row.querySelector(".le-dl");
              const html = downloadProgressHtml(job);
              if (existing) existing.outerHTML = html;
              else row.insertAdjacentHTML("beforeend", html);
              const actions = row.querySelector(".le-hf-file-head") || row.querySelector(".row");
              if (actions) {
                actions.querySelectorAll("[data-hf-url]").forEach((b) => b.remove());
              }
              wireDownloadControls(row);
            } else if (job) {
              const slot = document.getElementById("le-hf-url-dl-progress");
              if (slot) {
                slot.innerHTML = downloadProgressHtml(job);
                wireDownloadControls(slot);
              }
            }
            syncHfActiveDownloads();
            if (leMsgSpawn) {
              leMsgSpawn.innerHTML = `<p class="muted">${escapeHtml(t("models.hfDownloading"))}</p>`;
            }
          } catch (e) {
            if (btn) btn.disabled = false;
            if (leMsgSpawn) {
              leMsgSpawn.innerHTML = `<p class="le-error">${escapeHtml(
                e instanceof Error ? e.message : String(e),
              )}</p>`;
            }
          }
        };
        const wireHfFileDownloads = (root) => {
          root?.querySelectorAll("[data-hf-url]").forEach((btn) => {
            btn.addEventListener("click", () => {
              const url = btn.getAttribute("data-hf-url");
              if (url) void downloadHfUrl(url, btn);
            });
          });
          wireDownloadControls(root);
        };
        const renderHfFiles = (repoId, files) => {
          if (!files.length) {
            return `<p class="muted">${escapeHtml(t("models.hfNoGguf"))}</p>`;
          }
          return `<ul class="le-hf-files">${files
            .map((f) => {
              const size = formatApprox(f.size);
              const fileName = ggufFileNameFrom(f.path || f.url);
              const job = downloadJobFor(fileName, undefined);
              const inFlight =
                job &&
                (job.status === "downloading" ||
                  job.status === "paused" ||
                  job.status === "failed");
              return `<li class="le-hf-file-row" data-hf-file="${escapeHtml(fileName)}">
                <div class="le-hf-file-head">
                  <code title="${escapeHtml(f.path)}">${escapeHtml(f.path)}</code>
                  <div class="row">
                    ${size ? `<span class="muted">${escapeHtml(size)}</span>` : ""}
                    ${
                      inFlight
                        ? ""
                        : `<button type="button" data-hf-url="${escapeHtml(f.url)}">${escapeHtml(t("models.download"))}</button>`
                    }
                  </div>
                </div>
                ${inFlight ? downloadProgressHtml(job) : ""}
              </li>`;
            })
            .join("")}</ul>`;
        };
        const runHfSearch = async (query) => {
          const q = String(query ?? "").trim();
          if (!hfResults) return;
          if (!q) {
            hfResults.innerHTML = `<p class="muted">${escapeHtml(t("models.hfQueryRequired"))}</p>`;
            return;
          }
          const qInput = /** @type {HTMLInputElement|null} */ (document.getElementById("le-hf-query"));
          if (qInput) qInput.value = q;
          setLeBusy(true);
          hfResults.innerHTML = `<p class="muted">${escapeHtml(t("app.working"))}</p>`;
          try {
            const ans = await rpc("home.searchHuggingFaceModels", { query: q, limit: 20 }, {
              timeoutMs: 30_000,
            });
            if (ans.error) {
              hfResults.innerHTML = `<p class="le-error">${escapeHtml(errMsg(ans) || "failed")}</p>`;
              return;
            }
            const models = Array.isArray(ans.result?.models) ? ans.result.models : [];
            if (!models.length) {
              hfResults.innerHTML = `<p class="muted">${escapeHtml(t("models.hfNoResults"))}</p>`;
              return;
            }
            hfResults.innerHTML = `<ul class="le-hf-repos">${models
              .map((m) => {
                const dl = formatHfCount(m.downloads);
                const meta = [
                  m.gated ? t("models.hfGated") : "",
                  dl ? t("models.hfDownloads", { count: dl }) : "",
                ]
                  .filter(Boolean)
                  .join(" · ");
                const hubUrl = `https://huggingface.co/${m.id}`;
                return `<li class="le-hf-repo" data-hf-repo="${escapeHtml(m.id)}">
                  <div class="le-hf-repo-head">
                    <button type="button" class="le-hf-repo-btn" data-hf-expand="${escapeHtml(m.id)}">
                      <strong>${escapeHtml(m.id)}</strong>
                      ${meta ? `<span class="muted">${escapeHtml(meta)}</span>` : ""}
                      <span class="muted le-hf-expand-hint">${escapeHtml(t("models.hfShowFiles"))}</span>
                    </button>
                    <a class="muted" href="${escapeHtml(hubUrl)}" target="_blank" rel="noopener">${escapeHtml(t("models.hfOpenRepo"))}</a>
                  </div>
                  <div class="le-hf-repo-files" hidden></div>
                </li>`;
              })
              .join("")}</ul>`;
            hfResults.querySelectorAll("[data-hf-expand]").forEach((btn) => {
              btn.addEventListener("click", async () => {
                const repoId = btn.getAttribute("data-hf-expand");
                if (!repoId) return;
                const li = btn.closest(".le-hf-repo");
                const filesEl = li?.querySelector(".le-hf-repo-files");
                if (!filesEl) return;
                if (!filesEl.hidden && filesEl.dataset.loaded === "1") {
                  filesEl.hidden = true;
                  syncHfActiveDownloads();
                  return;
                }
                filesEl.hidden = false;
                if (filesEl.dataset.loaded === "1") {
                  // Re-paint so Stop/Continue progress returns onto each file row.
                  try {
                    const files = JSON.parse(filesEl.dataset.filesJson || "[]");
                    filesEl.innerHTML = renderHfFiles(repoId, files);
                    wireHfFileDownloads(filesEl);
                  } catch {
                    // keep prior DOM
                  }
                  syncHfActiveDownloads();
                  return;
                }
                filesEl.innerHTML = `<p class="muted">${escapeHtml(t("app.working"))}</p>`;
                try {
                  const filesAns = await rpc(
                    "home.listHuggingFaceGgufFiles",
                    { repoId },
                    { timeoutMs: 45_000 },
                  );
                  if (filesAns.error) {
                    filesEl.innerHTML = `<p class="le-error">${escapeHtml(errMsg(filesAns) || "failed")}</p>`;
                    return;
                  }
                  const files = Array.isArray(filesAns.result?.files) ? filesAns.result.files : [];
                  filesEl.dataset.filesJson = JSON.stringify(files);
                  filesEl.innerHTML = renderHfFiles(repoId, files);
                  filesEl.dataset.loaded = "1";
                  wireHfFileDownloads(filesEl);
                  syncHfActiveDownloads();
                } catch (e) {
                  filesEl.innerHTML = `<p class="le-error">${escapeHtml(
                    e instanceof Error ? e.message : String(e),
                  )}</p>`;
                }
              });
            });
          } catch (e) {
            hfResults.innerHTML = `<p class="le-error">${escapeHtml(
              e instanceof Error ? e.message : String(e),
            )}</p>`;
          } finally {
            setLeBusy(false);
          }
        };
        document.getElementById("le-hf-search")?.addEventListener("click", async () => {
          const q = /** @type {HTMLInputElement|null} */ (document.getElementById("le-hf-query"))
            ?.value?.trim();
          await runHfSearch(q);
        });
        document.getElementById("le-hf-quick")?.querySelectorAll(".le-hf-quick-btn").forEach((btn) => {
          btn.addEventListener("click", () => {
            const q = btn.getAttribute("data-hf-preset-q");
            void runHfSearch(q);
          });
        });
        document.getElementById("le-hf-query")?.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            document.getElementById("le-hf-search")?.click();
          }
        });
        document.getElementById("le-hf-url-dl")?.addEventListener("click", (ev) => {
          const url = /** @type {HTMLInputElement|null} */ (document.getElementById("le-hf-url"))
            ?.value?.trim();
          void downloadHfUrl(url || "", /** @type {HTMLElement} */ (ev.currentTarget));
        });
        document.getElementById("le-hf-url")?.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            document.getElementById("le-hf-url-dl")?.click();
          }
        });
        // Seed HuggingFace progress (URL paste + orphans from paused/partial jobs).
        {
          const urlSlot = document.getElementById("le-hf-url-dl-progress");
          const urlInput = /** @type {HTMLInputElement|null} */ (document.getElementById("le-hf-url"));
          const pastedName = urlInput?.value ? ggufFileNameFrom(urlInput.value) : "";
          if (urlSlot && pastedName) {
            const job = downloadJobFor(pastedName, undefined);
            if (job) {
              urlSlot.innerHTML = downloadProgressHtml(job);
              wireDownloadControls(urlSlot);
            }
          }
          syncHfActiveDownloads();
        }
        const warnNoGgufThen = async (prefer) => {
          if (ggufs.length > 0) {
            runLocal("home.enableLocalEngine", { prefer });
            return;
          }
          const modelLabel = recPrimary?.label || recPrimary?.id || "";
          // Tauri/WKWebView blocks window.confirm / alert (confirm returns false silently).
          if (!recPrimary?.id) {
            await confirmDialog({
              title: t("models.startLocal"),
              body: t("models.noGgufWarn"),
              okLabel: t("workflows.cancel"),
            });
            return;
          }
          const proceed = await confirmDialog({
            title: t("models.download"),
            body: t("models.noGgufWarnDownload", { model: modelLabel }),
            okLabel: t("models.download"),
          });
          if (!proceed) return;
          const modelId = recPrimary.id;
          try {
            const dl = await rpc("home.downloadLocalModel", { modelId }, { timeoutMs: 30_000 });
            if (dl.error) {
              showLeResult(dl, leMsgSpawn);
              return;
            }
            const r = dl.result || {};
            rememberDownloadJob({ ...r, modelId, status: r.status || "downloading" });
            localModelSubTab = "recommended";
            if (leMsgSpawn) {
              leMsgSpawn.innerHTML = `<p class="muted">${escapeHtml(
                t("models.downloading", { id: modelLabel || modelId }),
              )}</p>`;
            }
            if (isActiveLlmView()) await showView("local");
          } catch (e) {
            if (leMsgSpawn) {
              leMsgSpawn.innerHTML = `<p class="le-error">${escapeHtml(
                e instanceof Error ? e.message : String(e),
              )}</p>`;
            }
          }
        };
        document.getElementById("le-enable")?.addEventListener("click", () =>
          warnNoGgufThen("auto"),
        );
        document.getElementById("le-test")?.addEventListener("click", () =>
          runLocalTest(spawnOn ? "envoyhome-local" : "", leMsgSpawn),
        );
        document.getElementById("le-disable")?.addEventListener("click", () =>
          runLocal("home.disableLocalEngine", {}, 30_000, leMsgSpawn),
        );
        document.getElementById("le-ollama")?.addEventListener("click", () =>
          runLocal("home.enableOllama", {}, 30_000, leMsgOllama),
        );
        document.getElementById("le-disable-ollama")?.addEventListener("click", () =>
          runLocal("home.disableLocalEngine", {}, 30_000, leMsgOllama),
        );
        document.getElementById("le-test-ollama")?.addEventListener("click", () =>
          runLocalTest(ollamaOn ? "ollama" : "", leMsgOllama),
        );
        document.getElementById("le-ollama-model")?.addEventListener("change", (ev) => {
          const sel = /** @type {HTMLSelectElement} */ (ev.target);
          const model = String(sel.value || "").trim();
          if (!model) return;
          void runLocal("home.enableOllama", { model }, 30_000, leMsgOllama);
        });

        const setStrataMsg = (html) => {
          // Always re-query — a mid-RPC poll/refresh can replace the node.
          const box = document.getElementById("le-msg-strata");
          if (box) box.innerHTML = html;
        };
        const ensureStrataJobPoll = () => {
          if (strataJobPollTimer) return;
          strataJobPollTimer = setInterval(() => {
            if (strataPollInFlight) return;
            strataPollInFlight = true;
            void (async () => {
              try {
                const st = await rpc("home.getStrataStatus", {});
                const result = st.result || {};
                // Full rebuild only when the job finishes — mid-job rebuilds flash the page.
                if (!result.operationInProgress) {
                  if (strataJobPollTimer) {
                    clearInterval(strataJobPollTimer);
                    strataJobPollTimer = null;
                  }
                  lastStrataStatusPatch = null;
                  if (llmTab === "local") refreshLocalForStrata();
                  if (result.providerSelected === true && result.phase !== "error") {
                    void notifyLocalEngineReady(t("models.engineStrataShort"));
                  }
                  return;
                }
                if (llmTab !== "local") return;
                // Prefer poll status (human source labels) over partial WS merges.
                lastStrataFullStatus = { ...result };
                lastStrataStatusPatch = {
                  ...(lastStrataStatusPatch && typeof lastStrataStatusPatch === "object"
                    ? lastStrataStatusPatch
                    : {}),
                  ...result,
                  ...(result.download && typeof result.download === "object"
                    ? { download: result.download }
                    : {}),
                };
                // Do not showView("local") while user is on another sidebar page.
                if (!isActiveLlmView()) return;
                if (!patchStrataStatusDom(lastStrataStatusPatch)) {
                  refreshLocalForStrata();
                }
              } finally {
                strataPollInFlight = false;
              }
            })();
          }, 1000);
        };
        if (strataStatus.operationInProgress) ensureStrataJobPoll();
        const runStrata = async (method, params = {}, timeoutMs = 30_000) => {
          setLeBusy(true);
          setStrataMsg(`<p class="muted">${escapeHtml(t("app.working"))}</p>`);
          try {
            const ans = await rpc(method, params, { timeoutMs });
            if (ans.error) {
              const msg = errMsg(ans) || "failed";
              setStrataMsg(`<p class="le-error">${escapeHtml(msg)}</p>`);
              showToast(msg, "err");
              return;
            }
            const detached =
              method === "home.installStrata" ||
              method === "home.downloadStrataModel" ||
              method === "home.startStrata";
            if (method === "home.uninstallStrata") {
              // Rebuild first, then toast only if CLI is actually gone.
              if (llmTab === "local" && isActiveLlmView()) await showView("local");
              else refreshLocalForStrata();
              try {
                const st = await rpc("home.getStrataStatus", {});
                if (st.result?.cliInstalled) {
                  showToast(t("models.strataUninstallFailed"), "err");
                } else {
                  showToast(t("models.strataUninstallDone"), "ok");
                }
              } catch {
                showToast(t("models.strataUninstallDone"), "ok");
              }
            } else if (detached) {
              let strataSnap = null;
              if (method === "home.startStrata") {
                try {
                  const st = await rpc("home.getStrataStatus", {});
                  if (!st.error && st.result && typeof st.result === "object") {
                    strataSnap = st.result;
                    lastStrataFullStatus = { ...st.result };
                  }
                } catch {
                  /* poll / WS refresh */
                }
              }
              if (strataSnap && !strataSnap.operationInProgress) {
                lastStrataStatusPatch = null;
                if (llmTab === "local" && isActiveLlmView()) {
                  if (patchStrataStatusDom(strataSnap)) {
                    /* patched in place */
                  } else {
                    await showView("local");
                  }
                } else {
                  refreshLocalForStrata();
                }
                if (
                  strataSnap.providerSelected === true &&
                  strataSnap.phase !== "error"
                ) {
                  void notifyLocalEngineReady(t("models.engineStrataShort"));
                }
              } else {
                ensureStrataJobPoll();
                refreshLocalForStrata();
              }
            } else {
              const rebuildStrataCatalog =
                method === "home.removeStrataModel" ||
                method === "home.setStrataActiveModel";
              try {
                const st = await rpc("home.getStrataStatus", {});
                if (!st.error && st.result && typeof st.result === "object") {
                  lastStrataFullStatus = { ...st.result };
                  if (rebuildStrataCatalog) {
                    // Pack rows (Download / Remove / partial badges) are full-render only.
                    lastStrataStatusPatch = null;
                    if (llmTab === "local" && isActiveLlmView()) await showView("local");
                    else refreshLocalForStrata();
                  } else if (
                    llmTab === "local" &&
                    isActiveLlmView() &&
                    patchStrataStatusDom(st.result)
                  ) {
                    /* e.g. Stop — patch without full flash */
                  } else {
                    refreshLocalForStrata();
                  }
                } else {
                  refreshLocalForStrata();
                }
              } catch {
                refreshLocalForStrata();
              }
            }
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            setStrataMsg(`<p class="le-error">${escapeHtml(msg)}</p>`);
            showToast(msg, "err");
          } finally {
            setLeBusy(false);
            if (
              method === "home.startStrata" ||
              method === "home.stopStrata" ||
              method === "home.downloadStrataModel" ||
              method === "home.installStrata"
            ) {
              void rpc("home.getStrataStatus", {}).then((ans) => {
                if (ans.result && typeof ans.result === "object") {
                  lastStrataFullStatus = { ...ans.result };
                  patchStrataActionButtons(ans.result);
                }
              });
            }
          }
        };
        document.getElementById("le-strata-install")?.addEventListener("click", () => {
          void runStrata("home.installStrata", {}, 30_000);
        });
        document.getElementById("le-strata-start")?.addEventListener("click", () => {
          void (async () => {
            if (!(await confirmLocalEngineBeforeStart(t("models.engineStrataShort")))) {
              return;
            }
            void runStrata("home.startStrata", {}, 30_000);
          })();
        });
        document.getElementById("le-strata-stop")?.addEventListener("click", () => {
          void runStrata("home.stopStrata", {}, 60_000);
        });
        el.querySelectorAll("[data-strata-cancel]").forEach((btn) => {
          btn.addEventListener("click", () => {
            void (async () => {
              setLeBusy(true);
              try {
                const ans = await rpc("home.cancelStrataJob", {}, { timeoutMs: 120_000 });
                if (ans.error) {
                  showToast(errMsg(ans) || "cancel failed", "err");
                  return;
                }
                lastStrataStatusPatch = null;
                await refreshLocalWhenStrataIdle();
                showToast(t("models.strataCancelDone"), "ok");
              } catch (e) {
                showToast(e instanceof Error ? e.message : String(e), "err");
              } finally {
                setLeBusy(false);
              }
            })();
          });
        });
        el.querySelector(".le-rec-row--busy")?.scrollIntoView({
          block: "nearest",
          behavior: "smooth",
        });
        document.getElementById("le-strata-repair")?.addEventListener("click", () => {
          void (async () => {
            setLeBusy(true);
            setStrataMsg(`<p class="muted">${escapeHtml(t("app.working"))}</p>`);
            try {
              const ans = await rpc("home.repairStrataAccess", {}, { timeoutMs: 60_000 });
              if (ans.error) {
                const msg = errMsg(ans) || "failed";
                setStrataMsg(`<p class="le-error">${escapeHtml(msg)}</p>`);
                showToast(msg, "err");
                return;
              }
              showToast(
                ans.result?.message
                  ? String(ans.result.message)
                  : t("models.strataRepairAccessDone"),
                "ok",
              );
              refreshLocalForStrata();
            } catch (e) {
              const msg = e instanceof Error ? e.message : String(e);
              setStrataMsg(`<p class="le-error">${escapeHtml(msg)}</p>`);
              showToast(msg, "err");
            } finally {
              setLeBusy(false);
            }
          })();
        });
        document.getElementById("le-strata-uninstall")?.addEventListener("click", () => {
          void (async () => {
            // Tauri/WKWebView blocks window.confirm (returns false silently).
            if (
              !(await confirmDialog({
                title: t("models.strataUninstall"),
                body: t("models.strataUninstallConfirm"),
                okLabel: t("models.strataUninstall"),
                danger: true,
              }))
            ) {
              return;
            }
            // Longer than stop budget — uninstall aborts jobs then removes dirs.
            void runStrata("home.uninstallStrata", { deleteModels: false }, 120_000);
          })();
        });
        document.getElementById("le-strata-show-too-big")?.addEventListener("change", (ev) => {
          const box = /** @type {HTMLInputElement} */ (ev.target);
          strataShowTooBig = box.checked;
          if (isActiveLlmView()) void showView("local");
        });
        document.getElementById("le-strata-region")?.addEventListener("change", (ev) => {
          const sel = /** @type {HTMLSelectElement} */ (ev.target);
          const region = sel.value;
          if (region !== "auto" && region !== "cn" && region !== "global") return;
          void runStrata("home.setStrataDownloadRegion", { region }, 15_000);
        });
        el.querySelectorAll("[data-strata-use]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const familyId = btn.getAttribute("data-strata-use");
            if (!familyId) return;
            void (async () => {
              await runStrata("home.setStrataActiveModel", { familyId }, 30_000);
              showToast(t("models.strataUsePackDone"), "ok");
            })();
          });
        });
        el.querySelectorAll("[data-strata-remove]").forEach((btn) => {
          btn.addEventListener("click", () => {
            void (async () => {
              const familyId = btn.getAttribute("data-strata-remove");
              if (!familyId) return;
              const row = btn.closest("[data-strata-family]");
              const label =
                row?.querySelector(".le-rec-title strong")?.textContent?.trim() ||
                familyId;
              if (
                !(await confirmDialog({
                  title: t("models.strataRemovePack"),
                  body: t("models.strataRemovePackConfirm", { label }),
                  okLabel: t("models.strataRemovePack"),
                  danger: true,
                }))
              ) {
                return;
              }
              setLeBusy(true);
              try {
                const ans = await rpc(
                  "home.removeStrataModel",
                  { familyId },
                  { timeoutMs: 120_000 },
                );
                if (ans.error) {
                  showToast(errMsg(ans) || "failed", "err");
                  return;
                }
                lastStrataStatusPatch = null;
                try {
                  const st = await rpc("home.getStrataStatus", {});
                  if (!st.error && st.result && typeof st.result === "object") {
                    lastStrataFullStatus = { ...st.result };
                    noteStrataChatSig(st.result);
                  } else {
                    lastStrataFullStatus = undefined;
                  }
                } catch {
                  lastStrataFullStatus = undefined;
                }
                if (llmTab === "local" && isActiveLlmView()) await showView("local");
                else refreshLocalForStrata();
                showToast(t("models.strataRemovePackDone"), "ok");
              } catch (e) {
                showToast(e instanceof Error ? e.message : String(e), "err");
              } finally {
                setLeBusy(false);
              }
            })();
          });
        });
        el.querySelectorAll("[data-strata-dl]").forEach((btn) => {
          btn.addEventListener("click", () => {
            void (async () => {
              const familyId = btn.getAttribute("data-strata-dl");
              if (!familyId) return;
              const row = btn.closest("[data-strata-family]");
              const fit = row?.getAttribute("data-strata-fit") || "";
              const catalog = Array.isArray(strataStatus.catalog)
                ? strataStatus.catalog
                : [];
              const entry = catalog.find((e) => e && e.id === familyId);
              const label =
                (entry && String(entry.label || "")) || familyId;
              const size =
                entry && typeof entry.approxBytes === "number"
                  ? formatApprox(entry.approxBytes)
                  : "";
              const minRamGb =
                entry && typeof entry.minEffectiveMemoryBytes === "number"
                  ? String(
                      Math.round(entry.minEffectiveMemoryBytes / (1024 * 1024 * 1024)),
                    )
                  : "";
              // Fit is advisory — confirm size / memory, never hard-block at RPC.
              const confirmKey =
                fit === "does-not-fit"
                  ? "models.strataDownloadConfirmTooBig"
                  : fit === "tight"
                    ? "models.strataDownloadConfirmTight"
                    : "models.strataDownloadConfirm";
              // Tauri/WKWebView blocks window.confirm (returns false silently).
              if (
                !(await confirmDialog({
                  title: t("models.strataDownload"),
                  body: t(confirmKey, { label, size, minRamGb }),
                  okLabel: t("models.strataDownload"),
                }))
              ) {
                return;
              }
              void runStrata("home.downloadStrataModel", { familyId }, 30_000);
            })();
          });
        });
        return;
      }

      if (llmTab === "models") {
        let providers = [];
        let defaultId = "";
        let listErr = null;
        /** @type {Record<string, unknown>|null} */
        let strataStatusForModels = null;
        /** @type {Record<string, unknown>|null} */
        let localEngineForModels = null;
        if (aid) {
          const body = await listProvidersRpc(aid);
          if (body.error) listErr = errMsg(body);
          else {
            providers = body.result?.providers || [];
            defaultId = body.result?.defaultProviderId || "";
          }
          const needsStrata = providers.some((p) => p.id === "envoyhome-strata");
          const needsLocal = providers.some(
            (p) => p.id === "envoyhome-local" || p.id === "ollama",
          );
          if (needsStrata) {
            try {
              const ss = await rpc("home.getStrataStatus", {});
              if (ss.result && typeof ss.result === "object") {
                strataStatusForModels = ss.result;
                lastStrataFullStatus = { ...ss.result };
              }
            } catch {
              /* optional */
            }
          }
          if (needsLocal) {
            try {
              const le = await rpc("home.getLocalEngineStatus", {});
              if (le.result && typeof le.result === "object") {
                localEngineForModels = le.result;
              }
            } catch {
              /* optional */
            }
          }
        }

        const hasProviders = providers.length > 0;
        const localChatEngineUsed = (p) =>
          isLocalChatEngineProvider(p, strataStatusForModels, localEngineForModels);

        const pickerPresets = listProviderPresets({ includeLocal: false });
        const presetOpts = pickerPresets
          .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`)
          .join("");

        // Mesh-style: preset owns id/kind/label; user only edits key, model, endpoint.
        // Custom OpenAI / Anthropic compat are presets — no wire-kind picker.
        const addProviderFormHtml = `
          <p class="muted">${escapeHtml(t("models.presetHint"))}</p>
          <label>${escapeHtml(t("models.preset"))}
            <select name="preset" id="prov-preset">${presetOpts}</select>
          </label>
          <label>${escapeHtml(t("models.apiKey"))} <input name="apiKey" id="prov-apikey" type="password" autocomplete="off" placeholder="${escapeHtml(t("app.optional"))}" /></label>
          <p class="muted" id="prov-apikey-hint" hidden>${escapeHtml(t("models.needsApiKey"))}</p>
          <label id="prov-model-pick-wrap">${escapeHtml(t("models.model"))}
            <select id="prov-model-pick"></select>
          </label>
          <label id="prov-model-custom-wrap">${escapeHtml(t("models.modelCustom"))}
            <input name="model" id="prov-model" autocomplete="off" />
          </label>
          <p class="muted">${escapeHtml(t("models.modelHint"))}</p>
          <p class="muted" id="prov-preset-hint" hidden></p>
          <label id="prov-endpoint-wrap">${escapeHtml(t("models.endpoint"))}
            <input name="baseUrl" id="prov-base" autocomplete="off" />
          </label>
          <input type="hidden" name="id" id="prov-id" />
          <input type="hidden" name="kind" id="prov-kind" />
          <input type="hidden" name="label" id="prov-label" />
          ${providerRoutingFieldsHtml()}`;

        const cards = providers
          .map((p) => {
            const isCloud = String(p.kind || "").startsWith("cloud_");
            // Managed locals use a daemon-minted key (Strata) or no key (llama/Ollama) —
            // never show "Update API key" on those cards.
            const isManagedLocal =
              p.id === "envoyhome-strata" ||
              p.id === "envoyhome-local" ||
              p.id === "ollama";
            const canEditSecret =
              !isManagedLocal &&
              (isCloud ||
                String(p.kind || "") === "local_openai_compat" ||
                p.hasSecret === true);
            const place = p.placement || (isCloud ? "cloud" : "local");
            const props = providerRoutingSummaryText(p);
            const isDefault = isCloud && p.id === defaultId;
            const secretLabel = p.hasSecret
              ? t("models.secretOnFile")
              : t("models.secretMissing");
            const secretActionLabel = p.hasSecret
              ? t("models.updateApiKey")
              : t("models.addApiKey");
            const secretStatusHtml = canEditSecret
              ? ` · ${escapeHtml(secretLabel)} · <button type="button" class="linkish" data-edit-secret="${escapeHtml(p.id)}">${escapeHtml(secretActionLabel)}</button>`
              : "";
            return `<div class="card${isDefault ? " prov-card--default" : ""}" data-pid="${escapeHtml(p.id)}">
              <div class="prov-card-head">
                <strong>${escapeHtml(p.label || p.id)}</strong>
                ${isDefault ? `<span class="status-pill ok">${escapeHtml(t("channels.default"))}</span>` : ""}
                ${
                  localChatEngineUsed(p)
                    ? `<span class="status-pill ok">${escapeHtml(t("models.localChatEngine"))}</span>`
                    : ""
                }
                ${p.enabled ? "" : `<span class="muted">· ${escapeHtml(t("channels.disabled"))}</span>`}
              </div>
              <div class="muted${canEditSecret ? " prov-secret-line" : ""}">${escapeHtml(p.kind)} · ${escapeHtml(place)}${secretStatusHtml}</div>
              <div class="muted"><code>${escapeHtml(p.baseUrl || "")}</code></div>
              <div class="muted prov-card-routing-summary"${props ? "" : " hidden"}>${escapeHtml(props)}</div>
              <div class="row">
                ${
                  isCloud && !isDefault && p.enabled
                    ? `<button type="button" class="secondary" data-default="${escapeHtml(p.id)}">${escapeHtml(t("models.setDefault"))}</button>`
                    : ""
                }
                <button type="button" data-test="${escapeHtml(p.id)}">${escapeHtml(t("app.test"))}</button>
                <button type="button" class="secondary" data-toggle="${escapeHtml(p.id)}" data-en="${p.enabled ? "0" : "1"}">${
                  escapeHtml(p.enabled ? t("app.disable") : t("app.enable"))
                }</button>
                <button type="button" class="secondary" data-remove="${escapeHtml(p.id)}">${escapeHtml(t("app.remove"))}</button>
              </div>
              ${
                canEditSecret
                  ? `<form class="prov-secret-form" data-secret-id="${escapeHtml(p.id)}" hidden>
                <label>${escapeHtml(t("models.apiKey"))}${
                      p.hasSecret ? ` (${escapeHtml(t("models.secretOnFile"))})` : ""
                    }
                  <input type="password" name="apiKey" autocomplete="off" placeholder="${escapeHtml(t("models.updateApiKeyPlaceholder"))}" />
                </label>
                <div class="row">
                  <button type="submit">${escapeHtml(t("models.saveApiKey"))}</button>
                  <button type="button" class="secondary" data-secret-cancel="${escapeHtml(p.id)}">${escapeHtml(t("models.cancel"))}</button>
                </div>
              </form>`
                  : ""
              }
              <form class="prov-props-form" data-props-id="${escapeHtml(p.id)}">
                ${providerCardModelHtml(p)}
                ${providerRoutingFieldsHtml({
                  paramCountB: p.paramCountB,
                  costRank: p.costRank,
                  contextTokens: p.contextTokens,
                  latencyClass: p.latencyClass,
                  supportsVision: p.supportsVision,
                })}
              </form>
            </div>`;
          })
          .join("");

        const emptyHtml = `
          <p class="muted">${escapeHtml(t("models.emptyLead"))}</p>
          <p class="row"><button type="button" class="secondary" id="models-open-setup">${escapeHtml(t("setupGuide.openCta"))}</button></p>
          <form id="prov-save" class="card">
            <h3>${escapeHtml(t("models.addProvider"))}</h3>
            ${addProviderFormHtml}
            <button type="submit">${escapeHtml(t("models.saveProvider"))}</button>
          </form>
          <div id="prov-msg"></div>`;

        const listHtml = `
          <div class="prov-toolbar">
            <h3>${escapeHtml(t("models.configured"))}</h3>
            <button type="button" id="prov-add-open">${escapeHtml(t("models.addProvider"))}</button>
          </div>
          <div id="prov-msg"></div>
          ${cards}
          <div id="prov-add-modal" class="modal-backdrop" hidden>
            <div class="modal-card modal-card--wide" role="dialog" aria-modal="true" aria-labelledby="prov-add-title">
              <form id="prov-save" class="profile-gate-form">
                <h2 id="prov-add-title">${escapeHtml(t("models.addProvider"))}</h2>
                ${addProviderFormHtml}
                <div class="profile-gate-actions">
                  <button type="button" class="secondary" id="prov-add-cancel">${escapeHtml(t("models.cancel"))}</button>
                  <button type="submit">${escapeHtml(t("models.saveProvider"))}</button>
                </div>
              </form>
            </div>
          </div>`;

        el.innerHTML = shell(`
          ${!aid ? `<p class="muted">${escapeHtml(t("models.pickProfile"))}</p>` : ""}
          ${listErr ? `<p class="le-error">${escapeHtml(listErr)}</p>` : ""}
          ${aid ? (hasProviders ? listHtml : emptyHtml) : ""}`);
        wireTabs();
        document.getElementById("models-open-setup")?.addEventListener("click", () => {
          void openSetupGuide({ firstLaunch: false });
        });

        if (aid) {
          const applyPreset = () => {
            const form = document.getElementById("prov-save");
            const preset = presetById(document.getElementById("prov-preset")?.value);
            if (!preset) return;
            const idEl = document.getElementById("prov-id");
            const kindEl = document.getElementById("prov-kind");
            const baseEl = document.getElementById("prov-base");
            const modelEl = document.getElementById("prov-model");
            const labelEl = document.getElementById("prov-label");
            const pickEl = document.getElementById("prov-model-pick");
            const pickWrap = document.getElementById("prov-model-pick-wrap");
            const customWrap = document.getElementById("prov-model-custom-wrap");
            const keyHint = document.getElementById("prov-apikey-hint");
            const keyEl = document.getElementById("prov-apikey");
            const presetHint = document.getElementById("prov-preset-hint");
            const models = listPresetModels(preset);
            if (idEl) idEl.value = preset.defaultProviderId;
            if (kindEl) kindEl.value = preset.kind;
            if (labelEl) labelEl.value = preset.label;
            if (baseEl) {
              baseEl.value = preset.baseUrl || "";
              baseEl.placeholder = preset.endpointPlaceholder || "";
              baseEl.readOnly = preset.endpointEditable === false;
            }
            // Visible <select> so every curated id is browsable (datalist hid most).
            if (pickEl && pickWrap && customWrap && modelEl) {
              if (models.length) {
                pickWrap.hidden = false;
                pickEl.innerHTML =
                  models
                    .map((m) => {
                      const shown = m.label || m.id;
                      return `<option value="${escapeHtml(m.id)}">${escapeHtml(shown)}</option>`;
                    })
                    .join("") +
                  `<option value="__custom__">${escapeHtml(t("models.modelOther"))}</option>`;
                pickEl.value = models[0].id;
                modelEl.value = models[0].id;
                customWrap.hidden = true;
                fillRoutingFieldsFromProfile(form, models[0]);
              } else {
                pickWrap.hidden = true;
                pickEl.innerHTML = "";
                customWrap.hidden = false;
                modelEl.value = "";
                modelEl.placeholder = t("models.modelHint");
                fillRoutingFieldsFromProfile(form, {});
              }
            }
            if (presetHint) {
              if (preset.hint) {
                presetHint.hidden = false;
                presetHint.textContent = preset.hint;
              } else {
                presetHint.hidden = true;
                presetHint.textContent = "";
              }
            }
            if (keyHint) keyHint.hidden = !preset.needsSecret;
            if (keyEl) {
              keyEl.placeholder = preset.needsSecret ? "" : t("app.optional");
              keyEl.required = !!preset.needsSecret;
            }
          };
          const syncModelPick = () => {
            const form = document.getElementById("prov-save");
            const preset = presetById(document.getElementById("prov-preset")?.value);
            const pickEl = document.getElementById("prov-model-pick");
            const modelEl = document.getElementById("prov-model");
            const customWrap = document.getElementById("prov-model-custom-wrap");
            if (!pickEl || !modelEl || !customWrap) return;
            if (pickEl.value === "__custom__") {
              customWrap.hidden = false;
              modelEl.value = "";
              modelEl.focus();
              fillRoutingFieldsFromProfile(form, {});
            } else {
              customWrap.hidden = true;
              modelEl.value = pickEl.value;
              fillRoutingFieldsFromProfile(form, resolveModelProfile(preset, pickEl.value));
            }
          };
          document.getElementById("prov-preset")?.addEventListener("change", applyPreset);
          document.getElementById("prov-model-pick")?.addEventListener("change", syncModelPick);
          applyPreset();

          const modal = document.getElementById("prov-add-modal");
          const openModal = () => {
            if (!modal) return;
            modal.hidden = false;
            document.body.classList.add("modal-open");
            document.getElementById("prov-preset")?.focus();
          };
          const closeModal = () => {
            if (!modal) return;
            modal.hidden = true;
            document.body.classList.remove("modal-open");
          };
          document.getElementById("prov-add-open")?.addEventListener("click", openModal);
          document.getElementById("prov-add-cancel")?.addEventListener("click", closeModal);
          modal?.addEventListener("click", (ev) => {
            if (ev.target === modal) closeModal();
          });

          document.getElementById("prov-save")?.addEventListener("submit", async (ev) => {
            ev.preventDefault();
            const fd = new FormData(ev.target);
            const preset = presetById(String(fd.get("preset") || ""));
            const pid = String(fd.get("id") || "").trim();
            const kind = String(fd.get("kind") || preset?.kind || "");
            const baseUrl =
              String(fd.get("baseUrl") || "").trim() || String(preset?.baseUrl || "").trim();
            const pickVal = String(
              document.getElementById("prov-model-pick")?.value || "",
            ).trim();
            const typedModel = String(fd.get("model") || "").trim();
            // Other + empty must not fall through to catalog[0] with wiped Advanced caps.
            if (pickVal === "__custom__" && !typedModel) {
              const box = document.getElementById("prov-msg");
              if (box) {
                box.innerHTML = `<p class="le-error">${escapeHtml(t("models.needCustomModel"))}</p>`;
              }
              document.getElementById("prov-model")?.focus();
              return;
            }
            const model =
              typedModel ||
              (pickVal && pickVal !== "__custom__" ? pickVal : "") ||
              (pickVal !== "__custom__"
                ? listPresetModels(preset)?.[0]?.id || ""
                : "");
            const label = String(fd.get("label") || preset?.label || pid).trim();
            const apiKey = String(fd.get("apiKey") || "").trim();
            const box = document.getElementById("prov-msg");
            if (!pid || !kind) {
              if (box) box.innerHTML = `<p class="le-error">${escapeHtml(t("models.needIdKind"))}</p>`;
              return;
            }
            if (!baseUrl && (kind.startsWith("cloud_") || kind === "local_openai_compat")) {
              if (box) {
                box.innerHTML = `<p class="le-error">${escapeHtml(t("models.needEndpoint"))}</p>`;
              }
              return;
            }
            if (preset?.needsSecret && !apiKey) {
              if (box) {
                box.innerHTML = `<p class="le-error">${escapeHtml(t("models.needsApiKey"))}</p>`;
              }
              return;
            }
            const routingProps = routingPropsFromFormData(fd);
            const setAns = await rpc("home.setProvider", {
              id: pid,
              kind,
              ...(baseUrl ? { baseUrl } : {}),
              ...(model ? { model } : {}),
              label,
              enabled: true,
              ...routingProps,
            });
            if (setAns.error) {
              if (box) box.innerHTML = `<p class="le-error">${escapeHtml(errMsg(setAns))}</p>`;
              return;
            }
            if (apiKey) {
              const secAns = await rpc("home.setProviderSecret", {
                id: pid,
                field: "apiKey",
                value: apiKey,
              });
              if (secAns.error) {
                if (box) box.innerHTML = `<p class="le-error">${escapeHtml(errMsg(secAns))}</p>`;
                return;
              }
            }
            closeModal();
            if (box) {
              box.innerHTML = `<p class="muted">${escapeHtml(
                t(apiKey ? "models.savedWithKey" : "models.savedProvider", { id: pid }),
              )}</p>`;
            }
            // Daemon sets newest added cloud as defaultProviderId; local is singular / not a default pick.
            await showView("models");
          });

          el.querySelectorAll("form.prov-props-form").forEach((form) => {
            let saveInFlight = false;
            let saveQueued = false;
            let inputDebounce = 0;
            const ADV_PROP_NAMES = new Set([
              "paramCountB",
              "costRank",
              "contextTokens",
              "latencyClass",
              "supportsVision",
            ]);
            const resolveCardModel = () => {
              const fd = new FormData(form);
              const pick = String(fd.get("modelPick") || "");
              if (pick && pick !== "__custom__") return pick.trim();
              return String(fd.get("model") || "").trim();
            };
            const syncCardModelPickUi = () => {
              const pickEl = form.querySelector('[name="modelPick"]');
              const customWrap = form.querySelector(".prov-model-custom-field");
              const modelEl = form.querySelector('[name="model"]');
              if (!(pickEl instanceof HTMLSelectElement)) return;
              if (pickEl.value === "__custom__") {
                if (customWrap) customWrap.hidden = false;
                // Clear curated id + Advanced — do not persist until a real custom id is typed.
                if (modelEl instanceof HTMLInputElement) {
                  modelEl.value = "";
                  modelEl.focus();
                }
                fillRoutingFieldsFromProfile(form, {});
              } else {
                if (customWrap) customWrap.hidden = true;
                if (modelEl instanceof HTMLInputElement) modelEl.value = pickEl.value;
                const preset = matchPresetForProvider(
                  providers.find((x) => x.id === form.getAttribute("data-props-id")),
                );
                if (preset) {
                  fillRoutingFieldsFromProfile(
                    form,
                    resolveModelProfile(preset, pickEl.value),
                  );
                }
              }
            };
            const persistProps = async () => {
              const pid = form.getAttribute("data-props-id");
              const rec = providers.find((x) => x.id === pid);
              const box = document.getElementById("prov-msg");
              if (!rec || !pid) return;
              // Other selected but no custom id yet — do not wipe curated caps/model.
              const pickEl = form.querySelector('[name="modelPick"]');
              if (
                pickEl instanceof HTMLSelectElement &&
                pickEl.value === "__custom__" &&
                !String(form.querySelector('[name="model"]')?.value || "").trim()
              ) {
                return;
              }
              if (saveInFlight) {
                saveQueued = true;
                return;
              }
              saveInFlight = true;
              saveQueued = false;
              try {
                const fd = new FormData(form);
                const routingProps = routingPropsFromFormData(fd);
                const model = resolveCardModel();
                const ans = await rpc("home.setProvider", {
                  id: pid,
                  kind: rec.kind,
                  ...(rec.baseUrl ? { baseUrl: rec.baseUrl } : {}),
                  ...(model ? { model } : {}),
                  ...(rec.label ? { label: rec.label } : {}),
                  enabled: rec.enabled !== false,
                  ...routingProps,
                });
                if (ans.error) {
                  if (box) {
                    box.innerHTML = `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`;
                  }
                  return;
                }
                if (model) rec.model = model;
                for (const key of ADV_PROP_NAMES) {
                  if (!(key in routingProps)) continue;
                  const val = routingProps[key];
                  if (val == null) delete rec[key];
                  else rec[key] = val;
                }
                rec.supportsTools = true;
                const card = form.closest("[data-pid]");
                const summary = card?.querySelector(".prov-card-routing-summary");
                if (summary) {
                  const text = providerRoutingSummaryText(rec);
                  summary.textContent = text;
                  summary.hidden = !text;
                }
                if (box) {
                  box.innerHTML = `<p class="muted">${escapeHtml(
                    t("models.cardModelSaved", { model: model || rec.model || pid }),
                  )}</p>`;
                }
              } finally {
                saveInFlight = false;
                if (saveQueued) void persistProps();
              }
            };
            form.addEventListener("submit", (ev) => ev.preventDefault());
            form.addEventListener("change", (ev) => {
              const target = ev.target;
              if (!(target instanceof HTMLElement)) return;
              const name = target.getAttribute("name");
              if (name === "modelPick") {
                syncCardModelPickUi();
                const pickEl = form.querySelector('[name="modelPick"]');
                // Other: wait for a typed custom id — do not wipe caps on the old curated model.
                if (
                  pickEl instanceof HTMLSelectElement &&
                  pickEl.value === "__custom__"
                ) {
                  return;
                }
                window.clearTimeout(inputDebounce);
                void persistProps();
                return;
              }
              if (name === "model") {
                const pickEl = form.querySelector('[name="modelPick"]');
                const customId = String(
                  form.querySelector('[name="model"]')?.value || "",
                ).trim();
                // Still on Other with empty id — nothing to save yet.
                if (
                  pickEl instanceof HTMLSelectElement &&
                  pickEl.value === "__custom__" &&
                  !customId
                ) {
                  return;
                }
                window.clearTimeout(inputDebounce);
                void persistProps();
                return;
              }
              if (!name || !ADV_PROP_NAMES.has(name)) return;
              window.clearTimeout(inputDebounce);
              void persistProps();
            });
            // Debounced autosave while typing param count / custom model id.
            form.addEventListener("input", (ev) => {
              const target = ev.target;
              if (!(target instanceof HTMLInputElement)) return;
              const name = target.getAttribute("name");
              if (name !== "paramCountB" && name !== "model") return;
              window.clearTimeout(inputDebounce);
              inputDebounce = window.setTimeout(() => void persistProps(), 400);
            });
          });

          el.querySelectorAll("[data-default]").forEach((btn) => {
            btn.addEventListener("click", async () => {
              const pid = btn.getAttribute("data-default");
              const box = document.getElementById("prov-msg");
              const ans = await rpc("home.setDefaultProvider", {
                accountId: aid,
                providerId: pid,
              });
              if (box) {
                box.innerHTML = ans.error
                  ? `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`
                  : `<p class="muted">${escapeHtml(t("models.defaultSet", { id: pid }))}</p>`;
              }
              if (!ans.error) await showView("models");
            });
          });

          el.querySelectorAll("[data-test]").forEach((btn) => {
            btn.addEventListener("click", async () => {
              const ans = await rpc("home.testProvider", { id: btn.getAttribute("data-test") });
              const box = document.getElementById("prov-msg");
              if (box) {
                box.innerHTML = ans.error
                  ? `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`
                  : `<p class="muted">${escapeHtml(
                      t("models.testOk", {
                        model: ans.result?.model ? ` · ${ans.result.model}` : "",
                      }),
                    )}</p>`;
              }
            });
          });

          const resetSecretSubmit = (form) => {
            const submitBtn = form.querySelector('button[type="submit"]');
            if (submitBtn instanceof HTMLButtonElement) {
              submitBtn.disabled = false;
              submitBtn.textContent = t("models.saveApiKey");
            }
          };
          const closeSecretForm = (form) => {
            if (!(form instanceof HTMLFormElement)) return;
            form.hidden = true;
            form.dataset.saving = "";
            const input = form.querySelector('input[name="apiKey"]');
            if (input instanceof HTMLInputElement) input.value = "";
            resetSecretSubmit(form);
          };
          const closeAllSecretForms = (except) => {
            el.querySelectorAll("form.prov-secret-form").forEach((form) => {
              if (form === except) return;
              closeSecretForm(form);
            });
          };

          el.querySelectorAll("[data-edit-secret]").forEach((btn) => {
            btn.addEventListener("click", () => {
              const pid = btn.getAttribute("data-edit-secret");
              const form = el.querySelector(
                `form.prov-secret-form[data-secret-id="${CSS.escape(pid || "")}"]`,
              );
              if (!(form instanceof HTMLFormElement)) return;
              closeAllSecretForms(form);
              form.hidden = false;
              const input = form.querySelector('input[name="apiKey"]');
              if (input instanceof HTMLInputElement) {
                input.value = "";
                input.focus();
              }
            });
          });
          el.querySelectorAll("[data-secret-cancel]").forEach((btn) => {
            btn.addEventListener("click", () => {
              const pid = btn.getAttribute("data-secret-cancel");
              const form = el.querySelector(
                `form.prov-secret-form[data-secret-id="${CSS.escape(pid || "")}"]`,
              );
              closeSecretForm(form);
            });
          });
          el.querySelectorAll("form.prov-secret-form").forEach((form) => {
            form.addEventListener("submit", async (ev) => {
              ev.preventDefault();
              if (form.dataset.saving === "1") return;
              const pid = form.getAttribute("data-secret-id");
              const box = document.getElementById("prov-msg");
              if (!pid) return;
              const fd = new FormData(form);
              const apiKey = String(fd.get("apiKey") || "").trim();
              if (!apiKey) {
                if (box) {
                  box.innerHTML = `<p class="le-error">${escapeHtml(t("models.apiKeyRequired"))}</p>`;
                }
                return;
              }
              form.dataset.saving = "1";
              const submitBtn = form.querySelector('button[type="submit"]');
              if (submitBtn instanceof HTMLButtonElement) {
                submitBtn.disabled = true;
                submitBtn.textContent = t("models.savingApiKey");
              }
              try {
                const ans = await rpc("home.setProviderSecret", {
                  id: pid,
                  field: "apiKey",
                  value: apiKey,
                });
                if (ans.error) {
                  if (box) {
                    box.innerHTML = `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`;
                  }
                  return;
                }
                // Remount first, then write the flash — showView replaces #prov-msg.
                await showView("models");
                const after = document.getElementById("prov-msg");
                if (after) {
                  after.innerHTML = `<p class="muted">${escapeHtml(t("models.apiKeyUpdated", { id: pid }))}</p>`;
                }
              } finally {
                if (form.isConnected) {
                  form.dataset.saving = "";
                  resetSecretSubmit(form);
                }
              }
            });
          });

          el.querySelectorAll("[data-toggle]").forEach((btn) => {
            btn.addEventListener("click", async () => {
              const pid = btn.getAttribute("data-toggle");
              const row = providers.find((p) => p.id === pid);
              if (!row) return;
              const ans = await rpc("home.setProvider", {
                id: pid,
                kind: row.kind,
                enabled: btn.getAttribute("data-en") === "1",
                ...(row.baseUrl ? { baseUrl: row.baseUrl } : {}),
                ...(row.model ? { model: row.model } : {}),
                ...(row.label ? { label: row.label } : {}),
              });
              const box = document.getElementById("prov-msg");
              if (box) {
                box.innerHTML = ans.error
                  ? `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`
                  : `<p class="muted">${escapeHtml(t("app.updated"))}</p>`;
              }
              if (!ans.error) await showView("models");
            });
          });
          el.querySelectorAll("[data-remove]").forEach((btn) => {
            btn.addEventListener("click", async () => {
              const ans = await rpc("home.removeProvider", { id: btn.getAttribute("data-remove") });
              const box = document.getElementById("prov-msg");
              if (box) {
                box.innerHTML = ans.error
                  ? `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`
                  : `<p class="muted">${escapeHtml(t("app.removed"))}</p>`;
              }
              if (!ans.error) await showView("models");
            });
          });
        }
        return;
      }

      if (llmTab === "routing") {
        let placementFilter = "any";
        let autoSwitch = false;
        let enabledCount = 0;
        let daemonLocalOnly = false;
        /** Local-only cloud soft-fallback (default on when unset). */
        let localCloudFallback = true;
        let localEngineOn = false;
        let listErr = null;
        let mediaGenEnabled = false;
        let mediaGenHasProvider = false;
        let privacyEnabled = false;
        let privacyBlockEgress = true;
        let privacyReadable = false;
        if (aid) {
          const body = await listProvidersRpc(aid);
          if (body.error) listErr = errMsg(body);
          else {
            const providers = body.result?.providers || [];
            enabledCount = providers.filter((p) => p.enabled).length;
            placementFilter = body.result?.placementFilter || "any";
            autoSwitch = body.result?.autoModelSwitch?.enabled === true;
            daemonLocalOnly = body.result?.localOnly === true;
            localCloudFallback = body.result?.localCloudFallback !== false;
          }
          const mg = await rpc("home.getMediaGenerateConfig", { accountId: aid }).catch(() => null);
          if (mg && !mg.error) {
            mediaGenEnabled = mg.result?.enabled === true;
            mediaGenHasProvider = mg.result?.hasProvider === true;
          }
          const priv = await rpc("home.getPrivacyMode", { accountId: aid }).catch(() => null);
          if (priv && !priv.error) {
            privacyReadable = true;
            privacyEnabled = priv.result?.enabled === true;
            privacyBlockEgress = priv.result?.blockSmartHomeEgress !== false;
          }
        }
        try {
          const st = await rpc("home.getLocalEngineStatus", {});
          if (!st.error) {
            const mode = st.result?.mode || "off";
            localEngineOn = st.result?.enabled === true && mode !== "off";
          }
        } catch {
          /* status optional for Routing hints */
        }
        const canAutoSwitch = enabledCount >= 2;

        el.innerHTML = shell(`
          ${!aid ? `<p class="muted">${escapeHtml(t("models.pickProfile"))}</p>` : ""}
          ${listErr ? `<p class="le-error">${escapeHtml(listErr)}</p>` : ""}
          ${
            aid
              ? `<form id="routing-form" class="card routing-card" data-local-only="${daemonLocalOnly ? "1" : "0"}">
            <h3>${escapeHtml(t("models.routing"))}</h3>
            <p class="muted routing-hint">${escapeHtml(t("models.routingHint"))}</p>
            <fieldset class="pool-fieldset">
              <legend>${escapeHtml(t("models.pool"))}</legend>
              <label class="pool-option">
                <input type="radio" name="placementFilter" value="cloud" ${placementFilter === "cloud" ? "checked" : ""} />
                <span class="pool-option-copy">
                  <span class="pool-option-title">${escapeHtml(t("models.poolCloud"))}</span>
                  <span class="pool-option-desc muted">${escapeHtml(t("models.poolDescCloud"))}</span>
                </span>
              </label>
              <label class="pool-option">
                <input type="radio" name="placementFilter" value="local" ${placementFilter === "local" ? "checked" : ""} />
                <span class="pool-option-copy">
                  <span class="pool-option-title">${escapeHtml(t("models.poolLocal"))}</span>
                  <span class="pool-option-desc muted">${escapeHtml(t("models.poolDescLocal"))}</span>
                </span>
              </label>
              <label class="pool-option">
                <input type="radio" name="placementFilter" value="any" ${placementFilter === "any" ? "checked" : ""} />
                <span class="pool-option-copy">
                  <span class="pool-option-title">${escapeHtml(t("models.poolAny"))}</span>
                  <span class="pool-option-desc muted">${escapeHtml(t("models.poolDescAny"))}</span>
                </span>
              </label>
            </fieldset>
            <div id="routing-extras"></div>
          </form>
          <div class="card routing-card" style="margin-top:1rem">
            <h3>${escapeHtml(t("mediaGen.title"))}</h3>
            <p class="muted routing-hint">${escapeHtml(t("mediaGen.hint"))}</p>
            <label class="routing-check">
              <input type="checkbox" id="media-gen-enabled" ${mediaGenEnabled ? "checked" : ""} />
              <span>${escapeHtml(t("mediaGen.enabled"))}</span>
            </label>
            <p class="muted routing-hint" id="media-gen-provider-hint"></p>
            <div id="media-gen-msg"></div>
          </div>
          ${
            privacyReadable
              ? `<div class="card routing-card" style="margin-top:1rem">
            <h3>${escapeHtml(t("privacyMode.title"))}</h3>
            <p class="muted routing-hint">${escapeHtml(t("privacyMode.hint"))}</p>
            <label class="routing-check">
              <input type="checkbox" id="privacy-mode-enabled" ${privacyEnabled ? "checked" : ""} />
              <span>${escapeHtml(t("privacyMode.enabled"))}</span>
            </label>
            <label class="routing-check">
              <input type="checkbox" id="privacy-mode-egress" ${privacyBlockEgress ? "checked" : ""} ${
                  privacyEnabled ? "" : "disabled"
                } />
              <span>${escapeHtml(t("privacyMode.blockEgress"))}</span>
            </label>
            <p class="muted routing-hint">${escapeHtml(t("privacyMode.egressHint"))}</p>
            <div id="privacy-mode-msg"></div>
          </div>`
              : `<p class="muted routing-hint" style="margin-top:1rem">${escapeHtml(t("privacyMode.ownerOnly"))}</p>`
          }
          <div id="routing-msg"></div>`
              : ""
          }`);
        wireTabs();
        const mediaGenHint = document.getElementById("media-gen-provider-hint");
        if (mediaGenHint) {
          mediaGenHint.textContent = mediaGenHasProvider
            ? t("mediaGen.providerOk")
            : t("mediaGen.providerMissing");
        }
        const mediaGenCb = /** @type {HTMLInputElement | null} */ (
          document.getElementById("media-gen-enabled")
        );
        mediaGenCb?.addEventListener("change", async () => {
          const msg = document.getElementById("media-gen-msg");
          const ans = await rpc("home.setMediaGenerateConfig", {
            accountId: aid,
            enabled: mediaGenCb.checked === true,
          });
          if (msg) {
            msg.innerHTML = ans.error
              ? `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`
              : `<p class="muted">${escapeHtml(t("mediaGen.saved"))}</p>`;
          }
        });
        const privacyCb = /** @type {HTMLInputElement | null} */ (
          document.getElementById("privacy-mode-enabled")
        );
        const privacyEgressCb = /** @type {HTMLInputElement | null} */ (
          document.getElementById("privacy-mode-egress")
        );
        const persistPrivacy = async () => {
          if (!aid || !privacyCb || !privacyEgressCb) return;
          const msg = document.getElementById("privacy-mode-msg");
          privacyEgressCb.disabled = privacyCb.checked !== true;
          const ans = await rpc("home.setPrivacyMode", {
            accountId: aid,
            enabled: privacyCb.checked === true,
            blockSmartHomeEgress: privacyEgressCb.checked === true,
          });
          if (msg) {
            msg.innerHTML = ans.error
              ? `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`
              : `<p class="muted">${escapeHtml(t("privacyMode.saved"))}</p>`;
          }
        };
        privacyCb?.addEventListener("change", () => void persistPrivacy());
        privacyEgressCb?.addEventListener("change", () => void persistPrivacy());

        const routingForm = /** @type {HTMLFormElement | null} */ (
          document.getElementById("routing-form")
        );
        /** Keep pool radios; only rewrite auto-switch / Local-only hints (no full-view flash). */
        const syncRoutingExtras = (filter, switchChecked, cloudFallbackChecked = localCloudFallback) => {
          const extras = document.getElementById("routing-extras");
          if (!extras) return;
          const bits = [];
          if (filter === "any" && canAutoSwitch) {
            bits.push(`<label class="routing-check">
              <input type="checkbox" name="autoSwitch" ${switchChecked ? "checked" : ""} />
              <span>${escapeHtml(t("models.autoSwitch"))}</span>
            </label>
            <p class="muted routing-hint">${escapeHtml(t("models.autoSwitchHint"))}</p>`);
          } else if (filter === "any") {
            bits.push(`<p class="muted routing-hint">${escapeHtml(t("models.autoSwitchNeedTwo"))}</p>
            <input type="hidden" name="autoSwitch" value="" />`);
          } else {
            bits.push(`<p class="muted routing-hint">${escapeHtml(t("models.autoSwitchSmartOnly"))}</p>
            <input type="hidden" name="autoSwitch" value="" />`);
          }
          if (filter === "local") {
            bits.push(
              `<p class="muted routing-hint">${escapeHtml(t("models.localOnlySharedHint"))}</p>`,
            );
            if (privacyReadable) {
              bits.push(`<label class="routing-check">
              <input type="checkbox" name="localCloudFallback" ${
                cloudFallbackChecked ? "checked" : ""
              } />
              <span>${escapeHtml(t("models.localCloudFallback"))}</span>
            </label>
            <p class="muted routing-hint">${escapeHtml(t("models.localCloudFallbackHint"))}</p>`);
            } else {
              bits.push(
                `<p class="muted routing-hint">${escapeHtml(
                  cloudFallbackChecked
                    ? t("models.localCloudFallbackOnReadonly")
                    : t("models.localCloudFallbackOffReadonly"),
                )}</p>`,
              );
              bits.push(
                `<p class="muted routing-hint">${escapeHtml(t("models.localCloudFallbackOwnerOnly"))}</p>`,
              );
            }
          }
          if (!localEngineOn) {
            bits.push(
              `<p class="muted routing-hint">${escapeHtml(t("models.localOnlyHint"))}</p>`,
            );
          }
          extras.innerHTML = bits.join("");
        };
        syncRoutingExtras(placementFilter, autoSwitch, localCloudFallback);

        let routingSaveInFlight = false;
        let routingSaveQueued = false;
        const persistRouting = async () => {
          const form = /** @type {HTMLFormElement | null} */ (
            document.getElementById("routing-form")
          );
          if (!aid || !form) return;
          if (routingSaveInFlight) {
            routingSaveQueued = true;
            return;
          }
          routingSaveInFlight = true;
          routingSaveQueued = false;
          const fd = new FormData(form);
          const box = document.getElementById("routing-msg");
          const filter = String(fd.get("placementFilter") || "cloud");
          const switchOn =
            filter === "any" && canAutoSwitch && fd.get("autoSwitch") === "on";
          const leavingLocalOnly =
            form.getAttribute("data-local-only") === "1" && filter !== "local";
          // Local only is daemon-wide (shared: true). Use shared only when
          // entering Local only, or when leaving it (reset others to adaptive).
          // Never shared:true on ordinary Cloud / Smart Routing saves — that
          // would wipe other profiles' locked pools.
          try {
            let ans;
            if (filter === "local" || leavingLocalOnly) {
              // One RPC: enter or leave daemon-wide Local only (resume filter on leave).
              ans = await rpc("home.setPlacementFilter", {
                accountId: aid,
                filter,
                shared: true,
              });
            } else {
              ans = await rpc("home.setPlacementFilter", { accountId: aid, filter });
            }
            if (ans.error) {
              if (box) box.innerHTML = `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`;
              return;
            }
            ans = await rpc("home.setAutoModelSwitch", { accountId: aid, enabled: switchOn });
            if (ans.error) {
              if (box) box.innerHTML = `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`;
              return;
            }
            if (filter === "local" && privacyReadable) {
              const fallbackOn = fd.get("localCloudFallback") === "on";
              ans = await rpc("home.setLocalCloudFallback", { enabled: fallbackOn });
              if (ans.error) {
                if (box) box.innerHTML = `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`;
                return;
              }
              localCloudFallback = fallbackOn;
            }
            form.setAttribute("data-local-only", filter === "local" ? "1" : "0");
            // Preserve checkbox intent when staying on Smart Routing; otherwise hide it.
            syncRoutingExtras(filter, switchOn, localCloudFallback);
            if (box) box.innerHTML = "";
          } finally {
            routingSaveInFlight = false;
            if (routingSaveQueued) void persistRouting();
          }
        };
        routingForm?.addEventListener("submit", (ev) => ev.preventDefault());
        routingForm?.addEventListener("change", (ev) => {
          const target = ev.target;
          if (!(target instanceof HTMLInputElement)) return;
          if (
            target.name !== "placementFilter" &&
            target.name !== "autoSwitch" &&
            target.name !== "localCloudFallback"
          ) {
            return;
          }
          // Optimistic extras update so radios do not wait on RPC for layout.
          if (target.name === "placementFilter") {
            const form = document.getElementById("routing-form");
            const prevSwitch = form?.querySelector('input[name="autoSwitch"]');
            const wasOn = prevSwitch instanceof HTMLInputElement && prevSwitch.checked;
            const prevFb = form?.querySelector('input[name="localCloudFallback"]');
            const fbOn =
              prevFb instanceof HTMLInputElement ? prevFb.checked : localCloudFallback;
            syncRoutingExtras(target.value, wasOn, fbOn);
          } else if (target.name === "localCloudFallback") {
            localCloudFallback = target.checked;
          }
          void persistRouting();
        });
        return;
      }

      // memory
      {

        if (!aid) {
          el.innerHTML = shell(`<p>${escapeHtml(t("profile.pick"))}</p>`);
        wireTabs();
          return;
        }
        const listed = await rpc("home.listMemory", { accountId: aid });
        const mem = listed.result || {};
        const [embedAns, kbStatusAns, kbPolicyAns] = await Promise.all([
          rpc("home.getEmbedEngineStatus", {}),
          rpc("home.getKnowledgeStatus", { accountId: aid }),
          rpc("home.getKnowledgePolicy", { accountId: aid }),
        ]);
        const embedSt = embedAns.error ? {} : embedAns.result || {};
        const kbSt = kbStatusAns.error ? {} : kbStatusAns.result || {};
        const kbPol = kbPolicyAns.error
          ? { knowledgeInject: "auto", episodicInject: "auto" }
          : kbPolicyAns.result || { knowledgeInject: "auto", episodicInject: "auto" };
        const identityAns = await rpc("home.getIdentity", { accountId: aid }).catch(() => null);
        const identityFromRpc =
          typeof identityAns?.result?.markdown === "string" ? identityAns.result.markdown : "";
        // Always show a body: RPC may be missing on an older daemon, or file not seeded yet.
        const identityMd = identityFromRpc.trim() ? identityFromRpc : DEFAULT_IDENTITY_MD;
        const pendingLearns = await rpc("home.listPendingLearns", { accountId: aid });
        const learns =
          pendingLearns.result?.pending ||
          pendingLearns.result?.learns ||
          pendingLearns.result ||
          [];
        const list = Array.isArray(learns) ? learns : [];
        const learnKindLabel = (kind) => {
          const key = `memory.learnKind.${kind}`;
          const labeled = t(key);
          return labeled === key ? String(kind || t("memory.learnKind.unknown")) : labeled;
        };
        const cards = list
          .map((l) => {
            const summary = String(l.diff?.summary || l.summary || "").trim();
            const patch = typeof l.diff?.patch === "string" ? l.diff.patch.trim() : "";
            const stale = l.stale === true || l.status === "stale";
            const when = l.createdAt ? String(l.createdAt).slice(0, 19).replace("T", " ") : "";
            return `<div class="card mem-learn-card" data-id="${escapeHtml(l.id)}">
              <div class="mem-cap-title">
                <span class="mem-cap-label">${escapeHtml(learnKindLabel(l.kind))}</span>
                ${stale ? `<span class="status-pill warn">${escapeHtml(t("memory.learnStale"))}</span>` : ""}
              </div>
              <p class="mem-learn-summary">${escapeHtml(summary || t("memory.learnNoSummary"))}</p>
              ${
                patch
                  ? `<pre class="mem-learn-patch">${escapeHtml(patch.length > 400 ? `${patch.slice(0, 400)}…` : patch)}</pre>`
                  : ""
              }
              ${when ? `<p class="muted mem-learn-meta">${escapeHtml(when)}</p>` : ""}
              <div class="row">
                <button type="button" data-act="accept">${escapeHtml(t("app.accept"))}</button>
                <button type="button" data-act="reject">${escapeHtml(t("app.reject"))}</button>
              </div>
            </div>`;
          })
          .join("");
        const flushOn = mem.flushEnabled !== false;
        const reviewOn = mem.reviewEnabled !== false;
        const workflowAutoSaveOn = mem.workflowAutoSaveFromAgent === true;
        const retention = mem.sessionRetentionDays ?? 180;
        const noteLabel = (path) => {
          const p = String(path || "");
          if (p === "profile.json" || p.endsWith("/profile.json")) return t("memory.noteProfile");
          if (p === "IDENTITY.md" || p.endsWith("/IDENTITY.md")) return t("memory.noteIdentity");
          if (p === "MEMORY.md" || p.endsWith("/MEMORY.md")) return t("memory.noteMemory");
          if (/memory\/\d{4}-\d{2}-\d{2}\.md$/i.test(p) || /^\d{4}-\d{2}-\d{2}\.md$/i.test(p)) {
            return t("memory.noteDaily");
          }
          if (p === "COMPACT.md" || p.endsWith("/COMPACT.md") || /memory\/compact\//i.test(p)) {
            return t("memory.noteCompact");
          }
          return t("memory.noteOther", { path: p });
        };
        const caps = (mem.notes || [])
          .map((n) => {
            const onDisk = t("memory.capsChars", {
              used: String(n.rawChars ?? 0),
              cap: String(n.rawSoftCap ?? "?"),
            });
            const inPrompt = t("memory.capsChars", {
              used: String(n.injectChars ?? 0),
              cap: String(n.injectBudget ?? "?"),
            });
            return `<li class="mem-cap-item">
              <div class="mem-cap-title">${escapeHtml(noteLabel(n.path))}
                <code class="mem-cap-path">${escapeHtml(n.path || "")}</code>
              </div>
              <div class="mem-cap-metrics">
                <span><strong>${escapeHtml(t("memory.capsOnDisk"))}</strong> ${escapeHtml(onDisk)}</span>
                <span><strong>${escapeHtml(t("memory.capsInPrompt"))}</strong> ${escapeHtml(inPrompt)}</span>
              </div>
              ${
                n.truncated
                  ? `<p class="muted mem-cap-warn">${escapeHtml(t("memory.capsTruncated"))}</p>`
                  : ""
              }
            </li>`;
          })
          .join("");
        const profiles = mem.injectProfiles;
        const injectMode =
          mem.injectBudgetMode === "baseline" || mem.injectBudgetMode === "custom"
            ? mem.injectBudgetMode
            : "auto";
        const cloudSeed = profiles?.cloud || {};
        const customL1 =
          typeof mem.caps?.l1?.injectBudget === "number"
            ? mem.caps.l1.injectBudget
            : (cloudSeed.l1 ?? 4000);
        const customL2 =
          typeof mem.caps?.l2?.injectBudget === "number"
            ? mem.caps.l2.injectBudget
            : (cloudSeed.l2 ?? 20_000);
        const customL3 =
          typeof mem.caps?.l3?.injectBudget === "number"
            ? mem.caps.l3.injectBudget
            : (cloudSeed.l3 ?? 20_000);
        const profileCard = (id, labelKey) => {
          const p = profiles?.[id];
          if (!p) return "";
          const active = profiles.active === id;
          const fromLine =
            typeof p.contextTokens === "number" && p.sourceProviderId
              ? t("memory.injectFrom", {
                  provider: p.sourceProviderId,
                  tokens: String(p.contextTokens),
                })
              : t("memory.injectUnknownCtx");
          const split = t("memory.injectSplit", {
            l1: String(p.l1 ?? "?"),
            l2: String(p.l2 ?? "?"),
            l3: String(p.l3 ?? "?"),
          });
          return `<li class="mem-cap-item${active ? " mem-cap-item--active" : ""}"${active ? ` title="${escapeHtml(t("memory.injectActiveTitle"))}"` : ""}>
            <div class="mem-cap-title"><span class="mem-cap-label">${escapeHtml(t(labelKey))}</span></div>
            <p class="muted mem-cap-path">${escapeHtml(fromLine)}</p>
            <div class="mem-cap-metrics"><span>${escapeHtml(split)}</span></div>
          </li>`;
        };
        const modeOpt = (value, labelKey) =>
          `<option value="${value}"${injectMode === value ? " selected" : ""}>${escapeHtml(t(labelKey))}</option>`;
        const injectProfilesHtml = profiles
          ? `<div class="mem-inject-profiles">
            <h4>${escapeHtml(t("memory.injectProfiles"))}</h4>
            <p class="muted mem-caps-hint">${escapeHtml(t("memory.injectProfilesHint"))}</p>
            <div id="mem-inject-settings" class="mem-inject-form">
              <label>${escapeHtml(t("memory.injectMode"))}
                <select name="injectBudgetMode" id="mem-inject-mode">
                  ${modeOpt("auto", "memory.injectModeAuto")}
                  ${modeOpt("baseline", "memory.injectModeBaseline")}
                  ${modeOpt("custom", "memory.injectModeCustom")}
                </select>
              </label>
              <div id="mem-custom-caps" class="mem-custom-caps"${injectMode === "custom" ? "" : " hidden"}>
                <p class="muted mem-caps-hint">${escapeHtml(t("memory.injectCustomHint"))}</p>
                <label>${escapeHtml(t("memory.injectL1"))}
                  <input name="injectL1" type="number" min="0" step="1" value="${Number(customL1)}"
                    data-cloud-seed="${Number(cloudSeed.l1 ?? 4000)}" />
                </label>
                <label>${escapeHtml(t("memory.injectL2"))}
                  <input name="injectL2" type="number" min="0" step="1" value="${Number(customL2)}"
                    data-cloud-seed="${Number(cloudSeed.l2 ?? 20_000)}" />
                </label>
                <label>${escapeHtml(t("memory.injectL3"))}
                  <input name="injectL3" type="number" min="0" step="1" value="${Number(customL3)}"
                    data-cloud-seed="${Number(cloudSeed.l3 ?? 20_000)}" />
                </label>
              </div>
              <p id="mem-inject-status" class="muted mem-inject-status" hidden></p>
            </div>
            <ul class="caps">
              ${profileCard("cloud", "memory.injectCloud")}
              ${profileCard("local", "memory.injectLocal")}
            </ul>
          </div>`
          : "";

        // Knowledge + Home embed (defaults: inject=tool, embed off, Qwen3-Embedding 0.6B).
        const formatApproxKb = (bytes) => {
          const n = Number(bytes);
          if (!Number.isFinite(n) || n <= 0) return "";
          const gb = n / (1024 * 1024 * 1024);
          if (gb >= 1) return `${Math.round(gb * 10) / 10} GB`;
          return `${Math.round(n / (1024 * 1024))} MB`;
        };
        const kbInject = ["off", "tool", "auto"].includes(kbPol.knowledgeInject)
          ? kbPol.knowledgeInject
          : "auto";
        const kyInject = ["off", "tool", "auto"].includes(kbPol.episodicInject)
          ? kbPol.episodicInject
          : "auto";
        const ragOpt = (cur, value, labelKey) =>
          `<option value="${value}"${cur === value ? " selected" : ""}>${escapeHtml(t(labelKey))}</option>`;
        for (const job of Array.isArray(embedSt.downloads) ? embedSt.downloads : []) {
          rememberDownloadJob(job);
        }
        const embedMode = embedSt.mode || "off";
        const embedOn = embedSt.enabled === true && embedMode !== "off";
        const embedReady = embedSt.ready === true;
        const embedStatusLabel = !embedOn
          ? t("memory.embedStatusOff")
          : embedReady
            ? t("memory.embedStatusReady", { mode: embedMode })
            : t("memory.embedStatusNotReady", { mode: embedMode });
        const embedCatalog = Array.isArray(embedSt.catalog) ? embedSt.catalog : [];
        const activeEmbedFile =
          typeof embedSt.activeModelFile === "string" ? embedSt.activeModelFile : "";
        const embedRows = embedCatalog
          .map((m) => {
            if (!m?.id) return "";
            const fileName = typeof m.fileName === "string" ? m.fileName : "";
            const installed = m.installed === true;
            const job = downloadJobFor(fileName, m.id);
            const inFlight =
              job &&
              (job.status === "downloading" ||
                job.status === "paused" ||
                job.status === "failed");
            const size = formatApproxKb(m.approxBytes);
            const isActive = activeEmbedFile && activeEmbedFile === fileName;
            const useBtn = installed
              ? isActive
                ? `<span class="status-pill ok">${escapeHtml(t("memory.embedActive"))}</span>`
                : `<button type="button" class="secondary" data-embed-use="${escapeHtml(m.id)}">${escapeHtml(t("memory.embedUseModel"))}</button>`
              : inFlight
                ? ""
                : `<button type="button" data-embed-dl="${escapeHtml(m.id)}">${escapeHtml(t("memory.embedDownload"))}</button>`;
            return `<div class="le-rec-row${m.id === "qwen3-embedding-0.6b-q8_0" ? " primary" : ""}" data-model-id="${escapeHtml(m.id)}">
              <div class="le-rec-info">
                <div class="le-rec-title">
                  <strong>${escapeHtml(m.label || m.id)}</strong>
                  ${
                    m.id === "qwen3-embedding-0.6b-q8_0"
                      ? ` <span class="status-pill ok">${escapeHtml(t("models.recommended"))}</span>`
                      : ""
                  }
                  ${installed ? ` <span class="muted">${escapeHtml(t("memory.embedInstalled"))}</span>` : ""}
                </div>
                <div class="le-rec-meta muted">${size ? `<span>${escapeHtml(size)}</span>` : ""}</div>
                ${m.description ? `<div class="muted le-rec-desc">${escapeHtml(m.description)}</div>` : ""}
                ${inFlight ? downloadProgressHtml(job, "embed") : ""}
              </div>
              <div class="le-rec-actions">${useBtn}</div>
            </div>`;
          })
          .join("");
        const kbWhen = kbSt.lastReindexAt
          ? String(kbSt.lastReindexAt).slice(0, 19).replace("T", " ")
          : t("memory.knowledgeNever");
        const knowledgeEmbedHtml = `<div class="card" id="kb-embed-card">
            <h3>${escapeHtml(t("memory.knowledgeTitle"))}</h3>
            <p class="muted mem-caps-hint">${escapeHtml(t("memory.knowledgeHint"))}</p>
            <p class="muted">${escapeHtml(
              t("memory.knowledgeStatus", {
                count: String(kbSt.sectionCount ?? 0),
                when: kbWhen,
              }),
            )}${
              kbSt.embedStale
                ? ` · <span class="status-pill warn">${escapeHtml(t("memory.knowledgeStale"))}</span>`
                : ""
            }</p>
            <div class="row" style="gap:0.5rem;flex-wrap:wrap;margin:0.5rem 0">
              <button type="button" id="kb-reindex">${escapeHtml(t("memory.reindexKnowledge"))}</button>
            </div>
            <form id="kb-inject-policy" class="mem-inject-form" style="margin-top:0.75rem">
              <label>${escapeHtml(t("memory.injectKb"))}
                <select name="knowledgeInject">
                  ${ragOpt(kbInject, "off", "memory.ragInjectOff")}
                  ${ragOpt(kbInject, "tool", "memory.ragInjectTool")}
                  ${ragOpt(kbInject, "auto", "memory.ragInjectAuto")}
                </select>
              </label>
              <label>${escapeHtml(t("memory.injectKy"))}
                <select name="episodicInject">
                  ${ragOpt(kyInject, "off", "memory.ragInjectOff")}
                  ${ragOpt(kyInject, "tool", "memory.ragInjectTool")}
                  ${ragOpt(kyInject, "auto", "memory.ragInjectAuto")}
                </select>
              </label>
              <label>${escapeHtml(t("memory.injectKbBudget"))}
                <input name="knowledgeInjectBudget" type="number" min="0" max="32000" value="${escapeHtml(String(kbPol.knowledgeInjectBudget ?? 4000))}" />
              </label>
              <label>${escapeHtml(t("memory.injectKyBudget"))}
                <input name="episodicInjectBudget" type="number" min="0" max="32000" value="${escapeHtml(String(kbPol.episodicInjectBudget ?? 4000))}" />
              </label>
              <button type="submit">${escapeHtml(t("memory.saveKbPolicy"))}</button>
              <p id="kb-policy-status" class="muted" hidden></p>
            </form>
            <hr style="margin:1rem 0;border:none;border-top:1px solid var(--border, #333)" />
            <h4>${escapeHtml(t("memory.embedTitle"))}</h4>
            <p class="muted mem-caps-hint">${escapeHtml(t("memory.embedHint"))}</p>
            <p>
              <span class="status-pill ${embedReady ? "ok" : embedOn ? "warn" : ""}">${escapeHtml(embedStatusLabel)}</span>
              · ${escapeHtml(t("memory.embedDefaultModel", { id: embedSt.modelId || "qwen3-embedding-0.6b-q8_0" }))}
              · :${escapeHtml(String(embedSt.port || 18793))}
            </p>
            <div class="le-rec" style="margin-top:0.75rem">
              <h4>${escapeHtml(t("memory.embedCatalog"))}</h4>
              <div class="le-rec-list">${
                embedRows || `<p class="muted">${escapeHtml(t("memory.embedNoCatalog"))}</p>`
              }</div>
            </div>
            <label style="display:block;margin-top:0.75rem">${escapeHtml(t("memory.embedOllamaModel"))}
              <input id="kb-ollama-model" type="text" value="${escapeHtml(embedSt.ollamaModel || "nomic-embed-text")}" />
            </label>
            <div class="row" style="gap:0.5rem;flex-wrap:wrap;margin-top:0.75rem">
              <button type="button" id="kb-embed-enable-spawn">${escapeHtml(t("memory.embedEnableSpawn"))}</button>
              <button type="button" class="secondary" id="kb-embed-enable-ollama">${escapeHtml(t("memory.embedEnableOllama"))}</button>
              <button type="button" class="secondary" id="kb-embed-disable" ${embedOn ? "" : "disabled"}>${escapeHtml(t("memory.embedDisable"))}</button>
            </div>
            <div id="kb-embed-msg"></div>
          </div>`;

        el.innerHTML = shell(`
          <p class="muted">${escapeHtml(t("memory.hint"))} · backend <code>${escapeHtml(mem.backendId || "?")}</code>
            · ${escapeHtml(t("memory.pendingCount", {
              count: String(mem.pendingLearnCount ?? list.length),
              cap: String(mem.pendingLearnCap ?? "?"),
            }))}</p>
          <form id="mem-identity" class="card">
            <h3>${escapeHtml(t("memory.identityTitle"))}</h3>
            <p class="muted mem-caps-hint">${escapeHtml(t("memory.identityHint"))}</p>
            <textarea id="mem-identity-md" name="markdown" rows="14" class="mem-identity-editor" spellcheck="true">${escapeHtml(identityMd)}</textarea>
            <div class="row" style="margin-top:0.65rem;gap:0.5rem;flex-wrap:wrap">
              <button type="submit">${escapeHtml(t("memory.identitySave"))}</button>
              <button type="button" class="secondary" id="mem-identity-reset">${escapeHtml(t("memory.identityReset"))}</button>
            </div>
            <p id="mem-identity-status" class="muted" hidden></p>
          </form>
          <form id="mem-settings" class="card">
            <h3>${escapeHtml(t("memory.flushReview"))}</h3>
            <label class="mem-check">
              <input type="checkbox" name="flushEnabled" ${flushOn ? "checked" : ""} />
              <span>${escapeHtml(t("memory.flushEnabled"))}</span>
            </label>
            <label class="mem-check">
              <input type="checkbox" name="reviewEnabled" ${reviewOn ? "checked" : ""} />
              <span>${escapeHtml(t("memory.reviewEnabled"))}</span>
            </label>
            <label class="mem-check">
              <input type="checkbox" name="workflowAutoSaveFromAgent" ${workflowAutoSaveOn ? "checked" : ""} />
              <span>${escapeHtml(t("memory.workflowAutoSaveFromAgent"))}</span>
            </label>
            <p class="muted mem-caps-hint">${escapeHtml(t("memory.workflowAutoSaveHint"))}</p>
            <label>${escapeHtml(t("memory.sessionRetention"))} <input name="sessionRetentionDays" type="number" min="0" value="${retention}" /></label>
            <button type="submit">${escapeHtml(t("memory.saveSettings"))}</button>
          </form>
          ${knowledgeEmbedHtml}
          <div class="card">
            <h3>${escapeHtml(t("memory.caps"))}</h3>
            <p class="muted mem-caps-hint">${escapeHtml(t("memory.capsHint"))}</p>
            ${injectProfilesHtml}
            <ul class="caps">${caps || `<li class='muted'>${escapeHtml(t("memory.noNotes"))}</li>`}</ul>
            <p class="muted mem-caps-hint">${escapeHtml(t("memory.compactHint"))}</p>
            <button type="button" id="compact-now">${escapeHtml(t("memory.compact"))}</button>
          </div>
          <div class="card">
            <h3>${escapeHtml(t("memory.pending"))}</h3>
            <p class="muted mem-caps-hint">${escapeHtml(t("memory.pendingHint"))}</p>
            ${cards || `<p class="muted">${escapeHtml(t("memory.queueEmpty"))}</p>`}
          </div>`);
        wireTabs();
        wireDownloadControls(document.getElementById("kb-embed-card"));
        document.getElementById("kb-reindex")?.addEventListener("click", async () => {
          const msg = document.getElementById("kb-embed-msg");
          const ans = await rpc("home.reindexKnowledge", { accountId: aid });
          if (msg) {
            msg.innerHTML = ans.error
              ? `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`
              : `<p class="muted">${escapeHtml(
                  t("memory.reindexDone", {
                    count: String(ans.result?.sectionCount ?? 0),
                  }),
                )}</p>`;
          }
        });
        document.getElementById("kb-inject-policy")?.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const form = ev.target;
          if (!(form instanceof HTMLFormElement)) return;
          const fd = new FormData(form);
          const status = document.getElementById("kb-policy-status");
          const ans = await rpc("home.setKnowledgePolicy", {
            accountId: aid,
            knowledgeInject: String(fd.get("knowledgeInject") || "auto"),
            episodicInject: String(fd.get("episodicInject") || "auto"),
            knowledgeInjectBudget: Number(fd.get("knowledgeInjectBudget") || 4000),
            episodicInjectBudget: Number(fd.get("episodicInjectBudget") || 4000),
          });
          if (status) {
            status.hidden = false;
            if (ans.error) {
              status.textContent = errMsg(ans);
              status.className = "le-error";
            } else {
              status.textContent = t("memory.kbPolicySaved");
              status.className = "muted";
            }
          }
        });
        document.querySelectorAll("[data-embed-dl]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const modelId = btn.getAttribute("data-embed-dl");
            if (!modelId) return;
            const ans = await rpc("home.downloadEmbedModel", { modelId });
            const msg = document.getElementById("kb-embed-msg");
            if (ans.error) {
              if (msg) msg.innerHTML = `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`;
              return;
            }
            if (ans.result) patchDownloadProgressDom(ans.result, "embed");
            void showView("llm");
          });
        });
        document.querySelectorAll("[data-embed-use]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const modelId = btn.getAttribute("data-embed-use");
            if (!modelId) return;
            const ans = await rpc("home.enableEmbedEngine", {
              prefer: "spawn",
              modelId,
            });
            const msg = document.getElementById("kb-embed-msg");
            if (msg) {
              msg.innerHTML = ans.error
                ? `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`
                : `<p class="muted">${escapeHtml(t("memory.embedEnabledToast"))}</p>`;
            }
            if (!ans.error) void showView("llm");
          });
        });
        document.getElementById("kb-embed-enable-spawn")?.addEventListener("click", async () => {
          const ans = await rpc("home.enableEmbedEngine", { prefer: "spawn" });
          const msg = document.getElementById("kb-embed-msg");
          if (msg) {
            msg.innerHTML = ans.error
              ? `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`
              : `<p class="muted">${escapeHtml(t("memory.embedEnabledToast"))}</p>`;
          }
          if (!ans.error) void showView("llm");
        });
        document.getElementById("kb-embed-enable-ollama")?.addEventListener("click", async () => {
          const input = document.getElementById("kb-ollama-model");
          const ollamaModel =
            input instanceof HTMLInputElement && input.value.trim()
              ? input.value.trim()
              : "nomic-embed-text";
          const ans = await rpc("home.enableEmbedEngine", {
            prefer: "ollama",
            ollamaModel,
          });
          const msg = document.getElementById("kb-embed-msg");
          if (msg) {
            msg.innerHTML = ans.error
              ? `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`
              : `<p class="muted">${escapeHtml(t("memory.embedEnabledToast"))}</p>`;
          }
          if (!ans.error) void showView("llm");
        });
        document.getElementById("kb-embed-disable")?.addEventListener("click", async () => {
          const ans = await rpc("home.disableEmbedEngine", {});
          const msg = document.getElementById("kb-embed-msg");
          if (msg) {
            msg.innerHTML = ans.error
              ? `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`
              : `<p class="muted">${escapeHtml(t("memory.embedDisabledToast"))}</p>`;
          }
          if (!ans.error) void showView("llm");
        });
        document.getElementById("mem-identity")?.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const ta = document.getElementById("mem-identity-md");
          const status = document.getElementById("mem-identity-status");
          const markdown = ta instanceof HTMLTextAreaElement ? ta.value : "";
          const ans = await rpc("home.setIdentity", { accountId: aid, markdown });
          if (status) {
            status.hidden = false;
            if (ans.error) {
              status.textContent = errMsg(ans);
              status.className = "le-error";
            } else {
              status.textContent = t("memory.identitySaved");
              status.className = "muted";
              if (ta instanceof HTMLTextAreaElement && typeof ans.result?.markdown === "string") {
                ta.value = ans.result.markdown;
              }
            }
          }
        });
        document.getElementById("mem-identity-reset")?.addEventListener("click", async () => {
          const ok = await confirmDialog({
            title: t("memory.identityReset"),
            body: t("memory.identityResetConfirm"),
            okLabel: t("memory.identityReset"),
            danger: true,
          });
          if (!ok) return;
          const ans = await rpc("home.setIdentity", {
            accountId: aid,
            markdown: DEFAULT_IDENTITY_MD,
          });
          if (!ans.error) await showView("memory");
          else showToast(errMsg(ans), "err");
        });
        document.getElementById("mem-settings")?.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const fd = new FormData(ev.target);
          const ans = await rpc("home.setMemorySettings", {
            accountId: aid,
            flushEnabled: fd.get("flushEnabled") === "on",
            reviewEnabled: fd.get("reviewEnabled") === "on",
            workflowAutoSaveFromAgent: fd.get("workflowAutoSaveFromAgent") === "on",
            sessionRetentionDays: Number(fd.get("sessionRetentionDays")),
          });
          if (ans.error) {
            el.insertAdjacentHTML("beforeend", `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
            return;
          }
          await showView("memory");
        });
        const injectRoot = document.getElementById("mem-inject-settings");
        const modeEl = document.getElementById("mem-inject-mode");
        const customBox = document.getElementById("mem-custom-caps");
        const injectStatus = document.getElementById("mem-inject-status");
        const seedCustomFromCloud = () => {
          if (!customBox) return;
          customBox.querySelectorAll("input[data-cloud-seed]").forEach((input) => {
            const seed = Number(input.getAttribute("data-cloud-seed"));
            if (Number.isFinite(seed)) input.value = String(seed);
          });
        };
        const readInjectBody = () => {
          const modeRaw = String(modeEl?.value || "auto");
          const mode = modeRaw === "baseline" || modeRaw === "custom" ? modeRaw : "auto";
          const body = { accountId: aid, injectBudgetMode: mode };
          if (mode === "custom" && customBox) {
            const num = (name) => {
              const input = customBox.querySelector(`input[name="${name}"]`);
              return Math.max(0, Math.floor(Number(input?.value) || 0));
            };
            body.caps = {
              l1: { injectBudget: num("injectL1") },
              l2: { injectBudget: num("injectL2") },
              l3: { injectBudget: num("injectL3") },
            };
          }
          return body;
        };
        let injectSaving = false;
        let injectSaveQueued = false;
        const persistInject = async () => {
          if (injectSaving) {
            injectSaveQueued = true;
            return;
          }
          injectSaving = true;
          if (injectStatus) {
            injectStatus.hidden = false;
            injectStatus.textContent = t("memory.injectSaving");
          }
          try {
            do {
              injectSaveQueued = false;
              const ans = await rpc("home.setMemorySettings", readInjectBody());
              if (ans.error) {
                if (injectStatus) injectStatus.textContent = errMsg(ans);
                return;
              }
            } while (injectSaveQueued);
            await showView("memory");
          } finally {
            injectSaving = false;
          }
        };
        modeEl?.addEventListener("change", () => {
          const custom = modeEl.value === "custom";
          if (customBox) customBox.hidden = !custom;
          if (custom && injectMode !== "custom") seedCustomFromCloud();
          void persistInject();
        });
        customBox?.querySelectorAll('input[type="number"]').forEach((input) => {
          // Commit on change (blur / stepper) so mid-edit digits are not saved as 0.
          input.addEventListener("change", () => {
            if (modeEl?.value !== "custom") return;
            void persistInject();
          });
        });
        injectRoot?.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" && ev.target instanceof HTMLInputElement) {
            ev.preventDefault();
            ev.target.blur();
          }
        });
        document.getElementById("compact-now")?.addEventListener("click", async () => {
          const ans = await rpc("home.compactMemory", { accountId: aid });
          if (ans.error) {
            el.insertAdjacentHTML("beforeend", `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
            return;
          }
          await showView("memory");
        });
        el.querySelectorAll(".mem-learn-card button[data-act]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const idLearn = btn.closest(".mem-learn-card")?.dataset.id;
            if (!idLearn) return;
            const method = btn.dataset.act === "accept" ? "home.acceptLearn" : "home.rejectLearn";
            const ans = await rpc(method, { accountId: aid, id: idLearn });
            if (ans.error) {
              el.insertAdjacentHTML("beforeend", `<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
              return;
            }
            await showView("memory");
          });
        });
        return;
      }
    }


    if (id === "workflows") {
      const shell = (panel) =>
        `<h2>${escapeHtml(t("nav.workflows"))}</h2><div class="page-tab-panel">${panel}</div>`;
      const wireTabs = () => {};
      const aid = accountId();
      const isWorkflowsView = true;
      {
        const body = await rpc("home.listWorkflows", aid ? { accountId: aid } : {});
        const toolsBody = await rpc("home.listWorkflowTools", aid ? { accountId: aid } : {});
        const catalogueTools = toolsBody.result?.tools || [];
        /** @type {Map<string, { name: string, risk: string, source: string, summary: string, sampleArgs?: Record<string, unknown>, available: boolean, unavailableReason?: string }>} */
        const toolByName = new Map(catalogueTools.map((row) => [row.name, row]));
        /** Ready tools only — HA/MQTT appear after those channels are enabled. */
        const readyTools = catalogueTools.filter((r) => r.available !== false);
        /** Unavailable catalogue rows (e.g. sql_* before DuckDB) — show with reason, no insert. */
        const unavailableTools = catalogueTools.filter((r) => r.available === false);
        /** DuckDB local SQL tools present in catalogue when runtime is ready. */
        const sqlToolsReady = readyTools.some((r) => r.name === "sql_load");
        const countBySource = (src) => readyTools.filter((r) => r.source === src).length;
        const toolsSummaryText = t("workflows.toolsSummary", {
          builtin: String(countBySource("builtin")),
          skill: String(countBySource("skill")),
          smarthome: String(countBySource("smarthome")),
          mcp: String(countBySource("mcp")),
          available: String(readyTools.length),
        });
        const toolDatalistOptions = readyTools
          .map((r) => `<option value="${escapeHtml(r.name)}"></option>`)
          .join("");
        const workflows = body.result?.workflows || [];
        /** demo_* copies belong under sample cards below, not the main list. */
        const userWorkflows = workflows.filter((w) => !isDemoWorkflowId(w.id));
        /** @type {Map<string, (typeof workflows)[number]>} */
        const demoById = new Map(
          workflows.filter((w) => isDemoWorkflowId(w.id)).map((w) => [String(w.id), w]),
        );
        const list = userWorkflows
          .map((w) => {
            const en = w.enabled !== false;
            const acctAttr =
              w.source === "account" && w.accountId
                ? ` data-wf-account="${escapeHtml(w.accountId)}"`
                : "";
            const audience =
              w.source === "account"
                ? `${t("workflows.audienceAccount")}${w.accountId ? ` (${w.accountId})` : ""}`
                : t("workflows.audienceEveryone");
            return `<li class="wf-row" data-wf-id="${escapeHtml(w.id)}"${acctAttr}>
              <div class="wf-row-main">
                <strong><code>${escapeHtml(w.id)}</code></strong>
                <span class="muted wf-row-meta">${escapeHtml(audience)} · ${escapeHtml(en ? t("workflows.enabled") : t("workflows.disabled"))}</span>
              </div>
              <span class="row wf-row-actions">
                <button type="button" data-wf-edit="${escapeHtml(w.id)}"${acctAttr}>${escapeHtml(t("workflows.edit"))}</button>
                <button type="button" data-wf-toggle="${escapeHtml(w.id)}" data-en="${en ? "0" : "1"}"${acctAttr}>${escapeHtml(en ? t("app.disable") : t("app.enable"))}</button>
                <button type="button" data-wf-run="${escapeHtml(w.id)}"${acctAttr} ${aid ? "" : "disabled"}>${escapeHtml(t("workflows.runOnce"))}</button>
                <button type="button" class="secondary" data-wf-remove="${escapeHtml(w.id)}"${acctAttr}>${escapeHtml(t("app.remove"))}</button>
              </span>
            </li>`;
          })
          .join("");
        el.innerHTML = shell(`
          <div class="wf-toolbar row">
            <button type="button" id="wf-new">${escapeHtml(t("workflows.new"))}</button>
            <button type="button" class="secondary" id="reload-wf">${escapeHtml(t("workflows.reload"))}</button>
          </div>
          <p class="muted wf-list-hint">${escapeHtml(t("workflows.listHint"))}</p>
          <div id="wf-banner" class="le-section-msg"></div>
          <ul class="wf-list" id="wf-list">${list || `<li class='muted'>${escapeHtml(t("workflows.none"))}</li>`}</ul>

          <div id="wf-editor" class="modal-backdrop wf-editor-modal" hidden>
            <div class="modal-card wf-editor-card" role="dialog" aria-modal="true" aria-labelledby="wf-editor-title">
              <div class="wf-editor-head">
                <div class="wf-editor-head-text">
                  <h2 id="wf-editor-title">${escapeHtml(t("workflows.createTitle"))}</h2>
                  <p class="muted" id="wf-editor-hint">${escapeHtml(t("workflows.createHint"))}</p>
                </div>
                <button type="button" class="wf-editor-x" id="wf-editor-close" aria-label="${escapeHtml(t("workflows.close"))}">×</button>
              </div>
              <div class="wf-editor-body">
                <label class="wf-scope-label">${escapeHtml(t("workflows.whoCanUse"))}
                  <select id="wf-scope">
                    <option value="global" selected>${escapeHtml(t("workflows.scopeGlobalEveryone"))}</option>
                    ${
                      aid
                        ? `<option value="account">${escapeHtml(t("workflows.scopeAccountOnly"))} (${escapeHtml(aid)})</option>`
                        : ""
                    }
                  </select>
                </label>
                <p class="muted wf-scope-hint">${escapeHtml(t("workflows.whoCanUseHint"))}</p>
                <div class="wf-draft-bar">
                  <label class="wf-draft-label" for="wf-draft-text">${escapeHtml(t("workflows.draftLabel"))}</label>
                  <textarea id="wf-draft-text" rows="3" spellcheck="true"
                    placeholder="${escapeHtml(t("workflows.draftPlaceholder"))}"></textarea>
                  <span class="wf-draft-row">
                    <button type="button" id="wf-draft-go">${escapeHtml(t("workflows.draftAction"))}</button>
                    <span class="muted wf-draft-shortcut">${escapeHtml(t("workflows.draftShortcut"))}</span>
                  </span>
                  <p class="muted wf-draft-hint">${escapeHtml(t("workflows.draftHint"))}</p>
                </div>
                <div class="wf-mode-toggle" role="tablist" aria-label="${escapeHtml(t("workflows.modeLabel"))}">
                  <button type="button" class="secondary is-active" id="wf-mode-diagram" data-wf-mode="diagram">${escapeHtml(t("workflows.modeDiagram"))}</button>
                  <button type="button" class="secondary" id="wf-mode-yaml" data-wf-mode="yaml">${escapeHtml(t("workflows.modeYaml"))}</button>
                </div>
                <div id="wf-diagram-pane" class="wf-diagram-pane">
                  <div id="wf-canvas-host" class="wf-canvas-host"></div>
                </div>
                <div id="wf-yaml-pane" class="wf-yaml-pane" hidden>
                  <label class="wf-yaml-label">${escapeHtml(t("workflows.yamlLabel"))}
                    <textarea id="wf-yaml" rows="14" spellcheck="false"></textarea>
                  </label>
                  <div class="wf-insert-bar">
                    <label class="wf-insert-label">${escapeHtml(t("workflows.toolsInsertBar"))}
                      <span class="wf-insert-row">
                        <input id="wf-tool-pick" type="text" list="wf-tool-datalist" autocomplete="off"
                          placeholder="${escapeHtml(t("workflows.toolsPickPlaceholder"))}" />
                        <datalist id="wf-tool-datalist">${toolDatalistOptions}</datalist>
                        <button type="button" id="wf-tool-insert">${escapeHtml(t("workflows.toolsInsertAction"))}</button>
                      </span>
                    </label>
                  </div>
                </div>
                <details class="wf-tools-panel" id="wf-tools-panel">
                  <summary>${escapeHtml(t("workflows.toolsTitle"))}
                    <span class="wf-tools-summary-counts"> — ${escapeHtml(toolsSummaryText)}</span>
                  </summary>
                  <p class="muted wf-tools-hint">${escapeHtml(t("workflows.toolsHint"))}</p>
                  <div class="wf-tools-controls">
                    <label class="wf-tools-filter-label">${escapeHtml(t("workflows.toolsFilter"))}
                      <input id="wf-tools-filter" type="search" placeholder="${escapeHtml(t("workflows.toolsFilterPlaceholder"))}" />
                    </label>
                  </div>
                  <div id="wf-tools-browse">${
                    readyTools.length
                      ? ""
                      : `<p class="muted">${escapeHtml(t("workflows.toolsEmptyCatalogue"))}</p>`
                  }</div>
                </details>
              </div>
              <div class="wf-editor-footer">
                <div id="wf-msg" class="le-section-msg wf-editor-footer-msg"></div>
                <div class="row wf-editor-actions">
                  <button type="button" class="secondary" id="wf-cancel">${escapeHtml(t("workflows.cancel"))}</button>
                  <button type="button" class="secondary" id="wf-validate">${escapeHtml(t("workflows.validate"))}</button>
                  <button type="button" class="secondary" id="wf-editor-try" hidden>${escapeHtml(t("workflows.howtoTest"))}</button>
                  <button type="button" id="wf-save">${escapeHtml(t("workflows.save"))}</button>
                </div>
              </div>
            </div>
          </div>

          <details class="wf-howto card skill-source" open>
            <summary>${escapeHtml(t("workflows.howtoTitle"))}</summary>
            <p class="muted">${escapeHtml(t("workflows.howtoHint"))}</p>
            <div class="wf-howto-block" data-wf-demo="complex">
              <div class="wf-howto-head">
                <h4 class="muted">${escapeHtml(t("workflows.howtoComplex"))}</h4>
                <span class="wf-howto-actions">
                  <button type="button" class="secondary" id="wf-test-complex">${escapeHtml(t("workflows.howtoTest"))}</button>
                  <button type="button" id="wf-try-complex">${escapeHtml(t("workflows.howtoTry"))}</button>
                </span>
              </div>
              <p class="wf-howto-what">${escapeHtml(t("workflows.howtoComplexWhat"))}</p>
              <p class="muted wf-howto-blurb">${escapeHtml(t("workflows.howtoComplexHint"))}</p>
              <div class="wf-demo-saved" id="wf-saved-complex" hidden></div>
              <div class="wf-demo-canvas" id="wf-demo-complex"></div>
              <div class="wf-demo-run" id="wf-run-complex" hidden></div>
              <details class="wf-demo-yaml">
                <summary>${escapeHtml(t("workflows.howtoViewYaml"))}</summary>
                <pre class="skill-howto-md"><code>${escapeHtml(WORKFLOW_HOWTO_COMPLEX)}</code></pre>
              </details>
            </div>
            <div class="wf-howto-block" data-wf-demo="branch">
              <div class="wf-howto-head">
                <h4 class="muted">${escapeHtml(t("workflows.howtoBranch"))}</h4>
                <span class="wf-howto-actions">
                  <button type="button" class="secondary" id="wf-test-branch">${escapeHtml(t("workflows.howtoTest"))}</button>
                  <button type="button" id="wf-try-branch">${escapeHtml(t("workflows.howtoTry"))}</button>
                </span>
              </div>
              <p class="wf-howto-what">${escapeHtml(t("workflows.howtoBranchWhat"))}</p>
              <p class="muted wf-howto-blurb">${escapeHtml(t("workflows.howtoBranchHint"))}</p>
              <div class="wf-demo-saved" id="wf-saved-branch" hidden></div>
              <div class="wf-demo-canvas" id="wf-demo-branch"></div>
              <div class="wf-demo-run" id="wf-run-branch" hidden></div>
              <details class="wf-demo-yaml">
                <summary>${escapeHtml(t("workflows.howtoViewYaml"))}</summary>
                <pre class="skill-howto-md"><code>${escapeHtml(WORKFLOW_HOWTO_BRANCH)}</code></pre>
              </details>
            </div>
            <div class="wf-howto-block" data-wf-demo="linear">
              <div class="wf-howto-head">
                <h4 class="muted">${escapeHtml(t("workflows.howtoLinear"))}</h4>
                <span class="wf-howto-actions">
                  <button type="button" class="secondary" id="wf-test-linear">${escapeHtml(t("workflows.howtoTest"))}</button>
                  <button type="button" id="wf-try-linear">${escapeHtml(t("workflows.howtoTry"))}</button>
                </span>
              </div>
              <p class="wf-howto-what">${escapeHtml(t("workflows.howtoLinearWhat"))}</p>
              <p class="muted wf-howto-blurb">${escapeHtml(t("workflows.howtoLinearHint"))}</p>
              <div class="wf-demo-saved" id="wf-saved-linear" hidden></div>
              <div class="wf-demo-canvas" id="wf-demo-linear"></div>
              <div class="wf-demo-run" id="wf-run-linear" hidden></div>
              <details class="wf-demo-yaml">
                <summary>${escapeHtml(t("workflows.howtoViewYaml"))}</summary>
                <pre class="skill-howto-md"><code>${escapeHtml(WORKFLOW_HOWTO_LINEAR)}</code></pre>
              </details>
            </div>
            <div class="wf-howto-block" data-wf-demo="docs">
              <div class="wf-howto-head">
                <h4 class="muted">${escapeHtml(t("workflows.howtoDocs"))}</h4>
                <span class="wf-howto-actions">
                  <button type="button" class="secondary" id="wf-test-docs">${escapeHtml(t("workflows.howtoTest"))}</button>
                  <button type="button" id="wf-try-docs">${escapeHtml(t("workflows.howtoTry"))}</button>
                </span>
              </div>
              <p class="wf-howto-what">${escapeHtml(t("workflows.howtoDocsWhat"))}</p>
              <p class="muted wf-howto-blurb">${escapeHtml(t("workflows.howtoDocsHint"))}</p>
              <div class="wf-demo-saved" id="wf-saved-docs" hidden></div>
              <div class="wf-demo-canvas" id="wf-demo-docs"></div>
              <div class="wf-demo-run" id="wf-run-docs" hidden></div>
              <details class="wf-demo-yaml">
                <summary>${escapeHtml(t("workflows.howtoViewYaml"))}</summary>
                <pre class="skill-howto-md"><code>${escapeHtml(WORKFLOW_HOWTO_DOCS)}</code></pre>
              </details>
            </div>
            <div class="wf-howto-block" data-wf-demo="deck">
              <div class="wf-howto-head">
                <h4 class="muted">${escapeHtml(t("workflows.howtoDeck"))}</h4>
                <span class="wf-howto-actions">
                  <button type="button" class="secondary" id="wf-test-deck">${escapeHtml(t("workflows.howtoTest"))}</button>
                  <button type="button" id="wf-try-deck">${escapeHtml(t("workflows.howtoTry"))}</button>
                </span>
              </div>
              <p class="wf-howto-what">${escapeHtml(t("workflows.howtoDeckWhat"))}</p>
              <p class="muted wf-howto-blurb">${escapeHtml(t("workflows.howtoDeckHint"))}</p>
              <div class="wf-demo-saved" id="wf-saved-deck" hidden></div>
              <div class="wf-demo-canvas" id="wf-demo-deck"></div>
              <div class="wf-demo-run" id="wf-run-deck" hidden></div>
              <details class="wf-demo-yaml">
                <summary>${escapeHtml(t("workflows.howtoViewYaml"))}</summary>
                <pre class="skill-howto-md"><code>${escapeHtml(WORKFLOW_HOWTO_DECK)}</code></pre>
              </details>
            </div>
            <div class="wf-howto-block" data-wf-demo="data-pipeline">
              <div class="wf-howto-head">
                <h4 class="muted">${escapeHtml(t("workflows.howtoDataPipeline"))}</h4>
                <span class="wf-howto-actions">
                  <button type="button" class="secondary" id="wf-test-data-pipeline">${escapeHtml(t("workflows.howtoTest"))}</button>
                  <button type="button" id="wf-try-data-pipeline">${escapeHtml(t("workflows.howtoTry"))}</button>
                </span>
              </div>
              <p class="wf-howto-what">${escapeHtml(t("workflows.howtoDataPipelineWhat"))}</p>
              <p class="muted wf-howto-blurb">${escapeHtml(t("workflows.howtoDataPipelineHint"))}</p>
              <div class="wf-demo-saved" id="wf-saved-data-pipeline" hidden></div>
              <div class="wf-demo-canvas" id="wf-demo-data-pipeline"></div>
              <div class="wf-demo-run" id="wf-run-data-pipeline" hidden></div>
              <details class="wf-demo-yaml">
                <summary>${escapeHtml(t("workflows.howtoViewYaml"))}</summary>
                <pre class="skill-howto-md"><code>${escapeHtml(WORKFLOW_HOWTO_DATA_PIPELINE)}</code></pre>
              </details>
            </div>
            <div class="wf-howto-block${sqlToolsReady ? "" : " is-disabled"}" data-wf-demo="sql">
              <div class="wf-howto-head">
                <h4 class="muted">${escapeHtml(t("workflows.howtoSql"))}</h4>
                <span class="wf-howto-actions">
                  ${
                    sqlToolsReady
                      ? `<button type="button" class="secondary" id="wf-test-sql">${escapeHtml(t("workflows.howtoTest"))}</button>
                  <button type="button" id="wf-try-sql">${escapeHtml(t("workflows.howtoTry"))}</button>`
                      : `<button type="button" class="secondary" id="wf-sql-install">${escapeHtml(t("workflows.howtoSqlInstall"))}</button>`
                  }
                </span>
              </div>
              <p class="wf-howto-what">${escapeHtml(t("workflows.howtoSqlWhat"))}</p>
              <p class="muted wf-howto-blurb">${escapeHtml(
                sqlToolsReady ? t("workflows.howtoSqlHint") : t("workflows.howtoSqlNeedDuckdb"),
              )}</p>
              <div class="wf-demo-saved" id="wf-saved-sql" hidden></div>
              <div class="wf-demo-canvas" id="wf-demo-sql"></div>
              <div class="wf-demo-run" id="wf-run-sql" hidden></div>
              <details class="wf-demo-yaml">
                <summary>${escapeHtml(t("workflows.howtoViewYaml"))}</summary>
                <pre class="skill-howto-md"><code>${escapeHtml(WORKFLOW_HOWTO_SQL)}</code></pre>
              </details>
            </div>
            <div class="wf-howto-block" data-wf-demo="web">
              <div class="wf-howto-head">
                <h4 class="muted">${escapeHtml(t("workflows.howtoWeb"))}</h4>
                <span class="wf-howto-actions">
                  <button type="button" class="secondary" id="wf-test-web">${escapeHtml(t("workflows.howtoTest"))}</button>
                  <button type="button" id="wf-try-web">${escapeHtml(t("workflows.howtoTry"))}</button>
                </span>
              </div>
              <p class="wf-howto-what">${escapeHtml(t("workflows.howtoWebWhat"))}</p>
              <p class="muted wf-howto-blurb">${escapeHtml(t("workflows.howtoWebHint"))}</p>
              <div class="wf-demo-saved" id="wf-saved-web" hidden></div>
              <div class="wf-demo-canvas" id="wf-demo-web"></div>
              <div class="wf-demo-run" id="wf-run-web" hidden></div>
              <details class="wf-demo-yaml">
                <summary>${escapeHtml(t("workflows.howtoViewYaml"))}</summary>
                <pre class="skill-howto-md"><code>${escapeHtml(WORKFLOW_HOWTO_WEB)}</code></pre>
              </details>
            </div>
          </details>
          <details class="wf-debug">
            <summary class="muted">${escapeHtml(t("workflows.debug"))}</summary>
            ${pre(body)}
          </details>`);
        wireTabs();
        const setWfMsg = (html) => {
          const box = document.getElementById("wf-msg");
          if (box) box.innerHTML = html;
        };
        const setBanner = (html) => {
          const box = document.getElementById("wf-banner");
          if (box) box.innerHTML = html;
        };
        const wfAccountParam = (elBtn) => {
          const acct = elBtn.getAttribute("data-wf-account");
          return acct ? { accountId: acct } : {};
        };
        const editor = document.getElementById("wf-editor");
        const titleEl = document.getElementById("wf-editor-title");
        const hintEl = document.getElementById("wf-editor-hint");
        const yamlEl = /** @type {HTMLTextAreaElement | null} */ (document.getElementById("wf-yaml"));
        const scopeEl = /** @type {HTMLSelectElement | null} */ (document.getElementById("wf-scope"));
        const diagramPane = document.getElementById("wf-diagram-pane");
        const yamlPane = document.getElementById("wf-yaml-pane");
        const canvasHost = document.getElementById("wf-canvas-host");
        /** @type {"diagram" | "yaml"} */
        let wfViewMode = "diagram";
        /** @type {ReturnType<typeof mountWorkflowCanvas> | null} */
        let canvasApi = null;
        /** @type {Array<{ id: string, label: string, nodeType: string, prompt: string, out?: string }>} */
        let wfStepTemplates = [];

        const syncYamlFromCanvas = () => {
          if (!canvasApi || !yamlEl) return;
          yamlEl.value = graphToYaml(canvasApi.getGraph());
        };

        const refreshStepTemplates = async () => {
          const ans = await rpc(
            "home.listWorkflowStepTemplates",
            aid ? { accountId: aid } : {},
          );
          wfStepTemplates = Array.isArray(ans.result?.templates) ? ans.result.templates : [];
          canvasApi?.setStepTemplates?.(wfStepTemplates);
        };

        const mountOrRefreshCanvas = (yaml) => {
          if (!canvasHost) return false;
          const parsed = yamlToGraph(yaml || "");
          if (!parsed.ok) {
            setWfMsg(`<p class="le-error">${escapeHtml(parsed.error || t("workflows.invalid"))}</p>`);
            return false;
          }
          if (canvasApi) canvasApi.destroy();
          canvasApi = mountWorkflowCanvas(canvasHost, {
            graph: parsed.graph,
            tools: readyTools.map((r) => ({ name: r.name })),
            stepTemplates: wfStepTemplates,
            labels: {
              addStep: t("workflows.canvasAddStep"),
              addStepHeading: t("workflows.canvasAddStepHeading"),
              addStepTemplatesHeading: t("workflows.canvasAddStepTemplatesHeading"),
              addStepTemplatesEmpty: t("workflows.canvasAddStepTemplatesEmpty"),
              createCustomStep: t("workflows.createCustomStep"),
              createCustomStepHint: t("workflows.createCustomStepHint"),
              addSummarize: t("workflows.canvasAddSummarize"),
              addSummarizeHint: t("workflows.canvasAddSummarizeHint"),
              addFill: t("workflows.canvasAddFill"),
              addFillHint: t("workflows.canvasAddFillHint"),
              addTool: t("workflows.canvasAddTool"),
              addToolHeading: t("workflows.canvasAddToolHeading"),
              addToolEmpty: t("workflows.canvasAddToolEmpty"),
              addToolBlank: t("workflows.canvasAddToolBlank"),
              addToolBlankHint: t("workflows.canvasAddToolBlankHint"),
              delete: t("workflows.canvasDelete"),
              setEntry: t("workflows.canvasSetEntry"),
              hint: t("workflows.canvasHint"),
              inspector: t("workflows.canvasInspector"),
              selectHint: t("workflows.canvasSelectHint"),
              refinePrompt: t("workflows.refinePrompt"),
              saveAsStep: t("workflows.saveAsStep"),
              entry: t("workflows.canvasEntry"),
              zoomLabel: t("workflows.canvasZoom"),
              zoomIn: t("workflows.canvasZoomIn"),
              zoomOut: t("workflows.canvasZoomOut"),
              zoomReset: t("workflows.canvasZoomReset"),
              zoomResetShort: t("workflows.canvasZoomResetShort"),
            },
            onChange: () => {
              // Canvas remount rewrites YAML; only user graph edits clear "fresh create".
              preferFreshAiDraft = false;
              syncYamlFromCanvas();
              syncEditorPracticeMode();
              syncDraftGoLabel();
            },
            onDraftPrompt: async (node) => {
              if (!aid) {
                setWfMsg(`<p class="le-error">${escapeHtml(t("profile.pick"))}</p>`);
                return;
              }
              setWfMsg(`<p class="muted">${escapeHtml(t("workflows.refineWorking"))}</p>`);
              const ans = await rpc("home.draftWorkflowPrompt", {
                accountId: aid,
                nodeType: node.type === "llm_fill" ? "llm_fill" : "llm_summarize",
                ...(node.prompt ? { currentPrompt: node.prompt } : {}),
              });
              if (ans.error) {
                setWfMsg(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
                return;
              }
              const prompt = ans.result?.prompt;
              if (typeof prompt === "string" && prompt) {
                node.prompt = prompt;
                syncYamlFromCanvas();
                setWfMsg(`<p class="muted">${escapeHtml(t("workflows.refinePromptDone"))}</p>`);
              }
            },
            onSaveStepTemplate: async (node) => {
              if (node.type === "tool") return;
              const prompt = String(node.prompt || "").trim();
              if (!prompt) {
                setWfMsg(`<p class="le-error">${escapeHtml(t("workflows.saveAsStepNeedPrompt"))}</p>`);
                return;
              }
              const fields = await promptForm({
                title: t("workflows.saveAsStep"),
                fields: [
                  {
                    name: "label",
                    label: t("workflows.saveAsStepLabelPrompt"),
                    value: node.label || node.id || "",
                    placeholder: "Extract JSON",
                  },
                ],
                okLabel: t("workflows.saveAsStep"),
              });
              if (!fields?.label) return;
              // Global library so Your steps can reuse across workflows/profiles.
              const ans = await rpc("home.putWorkflowStepTemplate", {
                label: fields.label,
                nodeType: node.type === "llm_fill" ? "llm_fill" : "llm_summarize",
                prompt,
                ...(node.out ? { out: node.out } : {}),
              });
              if (ans.error) {
                setWfMsg(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
                return;
              }
              await refreshStepTemplates();
              node.label = fields.label;
              syncYamlFromCanvas();
              setWfMsg(
                `<p class="muted">${escapeHtml(
                  t("workflows.saveAsStepDone", { id: ans.result?.id || fields.label }),
                )}</p>`,
              );
            },
            onCreateStepTemplate: async () => {
              // Purpose-named template (e.g. "Extract JSON") — saved globally for reuse.
              // Uses in-app form: window.prompt is blocked in Tauri/WKWebView.
              if (!aid) {
                setWfMsg(`<p class="le-error">${escapeHtml(t("profile.pick"))}</p>`);
                return null;
              }
              const fields = await promptForm({
                title: t("workflows.createCustomStep"),
                fields: [
                  {
                    name: "label",
                    label: t("workflows.saveAsStepLabelPrompt"),
                    placeholder: "Extract JSON",
                  },
                  {
                    name: "prompt",
                    label: t("workflows.createStepPromptPrompt"),
                    multiline: true,
                    placeholder: t("workflows.createStepPromptPlaceholder"),
                  },
                ],
                okLabel: t("workflows.createCustomStepSave"),
                refinePrompt: {
                  fieldName: "prompt",
                  buttonLabel: t("workflows.refinePrompt"),
                  onRefine: async ({ values }) => {
                    const ans = await rpc("home.draftWorkflowPrompt", {
                      accountId: aid,
                      nodeType: "llm_fill",
                      ...(values.label ? { goal: values.label } : {}),
                      ...(values.prompt ? { currentPrompt: values.prompt } : {}),
                    });
                    if (ans.error) {
                      throw new Error(errMsg(ans));
                    }
                    const next = ans.result?.prompt;
                    if (typeof next !== "string" || !next.trim()) {
                      throw new Error(t("workflows.saveAsStepNeedPrompt"));
                    }
                    return next.trim();
                  },
                },
              });
              if (!fields) return null;
              if (!fields.label) return null;
              if (!fields.prompt) {
                setWfMsg(`<p class="le-error">${escapeHtml(t("workflows.saveAsStepNeedPrompt"))}</p>`);
                return null;
              }
              const nodeType = "llm_fill";
              const ans = await rpc("home.putWorkflowStepTemplate", {
                label: fields.label,
                nodeType,
                prompt: fields.prompt,
              });
              if (ans.error) {
                setWfMsg(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
                return null;
              }
              await refreshStepTemplates();
              setWfMsg(
                `<p class="muted">${escapeHtml(
                  t("workflows.saveAsStepDone", { id: ans.result?.id || fields.label }),
                )}</p>`,
              );
              return {
                nodeType,
                prompt: fields.prompt,
                id: ans.result?.id || undefined,
                label: fields.label,
              };
            },
          });
          syncYamlFromCanvas();
          void refreshStepTemplates();
          return true;
        };

        const setWfViewMode = (mode) => {
          if (mode === "diagram") {
            const yaml = yamlEl?.value || "";
            if (!mountOrRefreshCanvas(yaml)) {
              // Stay on YAML when parse fails.
              mode = "yaml";
            }
          } else if (canvasApi) {
            syncYamlFromCanvas();
          }
          wfViewMode = mode;
          if (diagramPane) diagramPane.hidden = mode !== "diagram";
          if (yamlPane) yamlPane.hidden = mode !== "yaml";
          document.getElementById("wf-mode-diagram")?.classList.toggle("is-active", mode === "diagram");
          document.getElementById("wf-mode-yaml")?.classList.toggle("is-active", mode === "yaml");
        };

        /** Practice mode: demo_* ids can be modified + tried, but not Saved as production. */
        let editorPracticeDemo = false;
        /** @type {"create" | "edit"} */
        let editorMode = "create";
        const syncEditorPracticeMode = () => {
          const id = yamlWorkflowId(yamlEl?.value || "");
          const practice = isDemoWorkflowId(id);
          editorPracticeDemo = practice;
          const saveBtn = document.getElementById("wf-save");
          const tryBtn = document.getElementById("wf-editor-try");
          if (saveBtn) saveBtn.hidden = practice;
          if (tryBtn) tryBtn.hidden = !practice;
          if (!titleEl || !hintEl) return;
          if (practice) {
            titleEl.textContent = t("workflows.demoPracticeTitle");
            hintEl.textContent = t("workflows.demoPracticeHint");
          } else {
            titleEl.textContent =
              editorMode === "edit" ? t("workflows.editTitle") : t("workflows.createTitle");
            hintEl.textContent =
              editorMode === "edit" ? t("workflows.editHint") : t("workflows.createHint");
          }
        };
        const onEditorEscape = (ev) => {
          if (ev.key === "Escape") {
            ev.preventDefault();
            closeEditor();
          }
        };
        const starterYaml = () => WORKFLOW_NEW_TEMPLATE.trim();
        const isBlankOrStarterYaml = (yaml) => {
          const trimmed = String(yaml || "").trim();
          return !trimmed || trimmed === starterYaml();
        };
        /**
         * Create mode starts as "fresh AI draft" so Diagram remount (which rewrites YAML)
         * does not flip the button to Revise with AI. Cleared after a successful draft or
         * when the user edits the graph/YAML.
         */
        let preferFreshAiDraft = false;
        let draftAiInFlight = false;
        const shouldReviseAiDraft = () => {
          if (preferFreshAiDraft) return false;
          if (editorMode === "edit") return true;
          return !isBlankOrStarterYaml(yamlEl?.value || "");
        };
        const syncDraftGoLabel = () => {
          const go = /** @type {HTMLButtonElement | null} */ (document.getElementById("wf-draft-go"));
          if (!go) return;
          const revise = shouldReviseAiDraft();
          go.textContent = revise ? t("workflows.reviseAction") : t("workflows.draftAction");
          go.disabled = draftAiInFlight;
        };
        const openEditor = (mode, yaml, scope, _opts = {}) => {
          if (!editor || !titleEl || !hintEl || !yamlEl || !scopeEl) return;
          editor.hidden = false;
          document.body.classList.add("modal-open");
          document.addEventListener("keydown", onEditorEscape);
          editorMode = mode === "edit" ? "edit" : "create";
          // New: first AI call is create until user edits or drafts successfully.
          preferFreshAiDraft = editorMode === "create";
          draftAiInFlight = false;
          yamlEl.value = yaml;
          scopeEl.value = scope === "account" && aid ? "account" : "global";
          setWfMsg("");
          setBanner("");
          setWfViewMode("diagram");
          syncEditorPracticeMode();
          syncDraftGoLabel();
        };
        const closeEditor = () => {
          if (canvasApi) {
            canvasApi.destroy();
            canvasApi = null;
          }
          preferFreshAiDraft = false;
          draftAiInFlight = false;
          editorPracticeDemo = false;
          const saveBtn = document.getElementById("wf-save");
          const tryBtn = document.getElementById("wf-editor-try");
          if (saveBtn) saveBtn.hidden = false;
          if (tryBtn) tryBtn.hidden = true;
          if (editor) editor.hidden = true;
          document.body.classList.remove("modal-open");
          document.removeEventListener("keydown", onEditorEscape);
          setWfMsg("");
        };

        const insertToolSample = (toolName) => {
          if (!yamlEl) return;
          const row = toolByName.get(toolName);
          if (!row) {
            setWfMsg(`<p class="le-error">${escapeHtml(t("workflows.toolsNeedPick"))}</p>`);
            return;
          }
          const stepId = toolName.replace(/[^a-zA-Z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "tool_step";
          const args = row.sampleArgs && typeof row.sampleArgs === "object" ? row.sampleArgs : {};
          const argsLines = Object.keys(args).length
            ? [
                "    args:",
                ...Object.entries(args).map(([k, v]) => {
                  const rendered =
                    typeof v === "string"
                      ? JSON.stringify(v)
                      : typeof v === "number" || typeof v === "boolean"
                        ? String(v)
                        : JSON.stringify(v);
                  return `      ${k}: ${rendered}`;
                }),
              ]
            : [];
          const snippet = ["  - id: " + stepId, "    type: tool", "    name: " + toolName, ...argsLines].join(
            "\n",
          );
          let text = yamlEl.value || "";
          if (/\nsteps:\s*\n/.test(text) || /^steps:\s*\n/.test(text)) {
            text = text.replace(/(^|\n)steps:\s*\n/, `$1steps:\n${snippet}\n`);
          } else if (/\nnodes:\s*\n/.test(text) || /^nodes:\s*\n/.test(text)) {
            text = text.replace(/(^|\n)nodes:\s*\n/, `$1nodes:\n${snippet}\n`);
          } else {
            text = `${text.replace(/\s*$/, "")}\nsteps:\n${snippet}\n`;
          }
          yamlEl.value = text;
          yamlEl.focus();
          setWfMsg(
            `<p class="muted">${escapeHtml(t("workflows.toolsInserted"))}: <code>${escapeHtml(toolName)}</code></p>`,
          );
        };

        const sourceLabel = (src) => {
          if (src === "skill") return t("workflows.toolsSourceSkill");
          if (src === "smarthome") return t("workflows.toolsSourceSmarthome");
          if (src === "mcp") return t("workflows.toolsSourceMcp");
          return t("workflows.toolsSourceBuiltin");
        };

        const renderToolsBrowse = () => {
          const host = document.getElementById("wf-tools-browse");
          if (!host) return;
          const filterEl = /** @type {HTMLInputElement | null} */ (document.getElementById("wf-tools-filter"));
          const q = (filterEl?.value || "").trim().toLowerCase();
          const matchRow = (row) => {
            if (!q) return true;
            const hay =
              `${row.name} ${row.summary || ""} ${row.risk || ""} ${row.source || ""} ${row.unavailableReason || ""}`.toLowerCase();
            return hay.includes(q);
          };
          const filtered = readyTools.filter(matchRow);
          const filteredOff = unavailableTools.filter(matchRow);
          if (!filtered.length && !filteredOff.length) {
            host.innerHTML = `<p class="muted">${escapeHtml(
              readyTools.length || unavailableTools.length
                ? t("workflows.toolsEmpty")
                : t("workflows.toolsEmptyCatalogue"),
            )}</p>`;
            return;
          }
          const readyHtml = ["builtin", "skill", "smarthome", "mcp"]
            .map((src) => {
              const rows = filtered.filter((r) => r.source === src);
              if (!rows.length) return "";
              const items = rows
                .map((row) => {
                  return `<li class="wf-tool-row" title="${escapeHtml(row.summary || "")}">
                    <div class="wf-tool-main">
                      <code>${escapeHtml(row.name)}</code>
                      <span class="muted wf-tool-risk">${escapeHtml(row.risk)}</span>
                      <span class="pill ok" style="margin-left:0.35rem">${escapeHtml(t("workflows.toolsAvailable"))}</span>
                    </div>
                    <p class="muted wf-tool-summary">${escapeHtml(row.summary || "")}</p>
                    <button type="button" class="secondary" data-wf-insert-tool="${escapeHtml(row.name)}">${escapeHtml(t("workflows.toolsInsert"))}</button>
                  </li>`;
                })
                .join("");
              return `<div class="wf-tool-group">
                <h4 class="muted">${escapeHtml(sourceLabel(src))} (${rows.length})</h4>
                <ul class="wf-tool-list">${items}</ul>
              </div>`;
            })
            .join("");
          const offHtml = filteredOff.length
            ? `<div class="wf-tool-group wf-tool-group-off">
                <h4 class="muted">${escapeHtml(t("workflows.toolsUnavailableTitle"))} (${filteredOff.length})</h4>
                <p class="muted wf-tools-hint">${escapeHtml(t("workflows.toolsUnavailableHint"))}</p>
                <ul class="wf-tool-list">${filteredOff
                  .map((row) => {
                    return `<li class="wf-tool-row wf-tool-row-off" title="${escapeHtml(row.unavailableReason || row.summary || "")}">
                      <div class="wf-tool-main">
                        <code>${escapeHtml(row.name)}</code>
                        <span class="muted wf-tool-risk">${escapeHtml(row.risk)}</span>
                        <span class="pill muted" style="margin-left:0.35rem">${escapeHtml(t("workflows.toolsUnavailable"))}</span>
                      </div>
                      <p class="muted wf-tool-summary">${escapeHtml(row.unavailableReason || row.summary || "")}</p>
                    </li>`;
                  })
                  .join("")}</ul>
              </div>`
            : "";
          host.innerHTML = `${readyHtml}${offHtml}`;
          host.querySelectorAll("[data-wf-insert-tool]").forEach((btn) => {
            btn.addEventListener("click", () => {
              const name = btn.getAttribute("data-wf-insert-tool");
              if (name) insertToolSample(name);
            });
          });
        };

        document.getElementById("wf-tools-filter")?.addEventListener("input", () => {
          renderToolsBrowse();
        });
        document.getElementById("wf-tool-insert")?.addEventListener("click", () => {
          const pick = /** @type {HTMLInputElement | null} */ (document.getElementById("wf-tool-pick"));
          const name = (pick?.value || "").trim();
          insertToolSample(name);
        });
        document.getElementById("wf-tool-pick")?.addEventListener("keydown", (ev) => {
          if (ev.key !== "Enter") return;
          ev.preventDefault();
          const pick = /** @type {HTMLInputElement | null} */ (document.getElementById("wf-tool-pick"));
          insertToolSample((pick?.value || "").trim());
        });
        renderToolsBrowse();

        document.getElementById("wf-mode-diagram")?.addEventListener("click", () => {
          setWfViewMode("diagram");
        });
        document.getElementById("wf-mode-yaml")?.addEventListener("click", () => {
          setWfViewMode("yaml");
        });
        const runWorkflowDraft = async () => {
          if (draftAiInFlight) return;
          if (!aid) {
            setWfMsg(`<p class="le-error">${escapeHtml(t("profile.pick"))}</p>`);
            return;
          }
          const draftEl = /** @type {HTMLTextAreaElement | null} */ (
            document.getElementById("wf-draft-text")
          );
          const text = (draftEl?.value || "").trim();
          if (!text) {
            setWfMsg(`<p class="le-error">${escapeHtml(t("workflows.draftNeedText"))}</p>`);
            return;
          }
          // Sync canvas → YAML before revise so we send the latest graph.
          if (wfViewMode === "diagram" && canvasApi) syncYamlFromCanvas();
          const currentYaml = (yamlEl?.value || "").trim();
          const revise = shouldReviseAiDraft();
          draftAiInFlight = true;
          syncDraftGoLabel();
          if (draftEl) draftEl.readOnly = true;
          setWfMsg(
            `<p class="muted">${escapeHtml(
              revise ? t("workflows.reviseWorking") : t("workflows.draftWorking"),
            )}</p>`,
          );
          try {
            const ans = await rpc("home.draftWorkflow", {
              accountId: aid,
              text,
              hintTools: readyTools.map((r) => r.name).slice(0, 40),
              ...(revise ? { currentYaml } : {}),
            });
            if (ans.error) {
              setWfMsg(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
              return;
            }
            const drafted = ans.result?.yaml;
            if (typeof drafted !== "string" || !drafted) {
              setWfMsg(`<p class="le-error">${escapeHtml(t("workflows.invalid"))}</p>`);
              return;
            }
            if (yamlEl) yamlEl.value = drafted;
            preferFreshAiDraft = false;
            // Keep the description so the user can revise again; remount Diagram always.
            setWfMsg(
              `<p class="muted">${escapeHtml(
                revise ? t("workflows.reviseDone") : t("workflows.draftDone"),
              )}</p>`,
            );
            syncEditorPracticeMode();
            if (!mountOrRefreshCanvas(drafted)) {
              setWfViewMode("yaml");
              return;
            }
            wfViewMode = "diagram";
            if (diagramPane) diagramPane.hidden = false;
            if (yamlPane) yamlPane.hidden = true;
            document.getElementById("wf-mode-diagram")?.classList.toggle("is-active", true);
            document.getElementById("wf-mode-yaml")?.classList.toggle("is-active", false);
          } finally {
            draftAiInFlight = false;
            if (draftEl) draftEl.readOnly = false;
            syncDraftGoLabel();
          }
        };
        document.getElementById("wf-draft-go")?.addEventListener("click", () => {
          void runWorkflowDraft();
        });
        document.getElementById("wf-draft-text")?.addEventListener("keydown", (ev) => {
          if (ev.key !== "Enter" || !(ev.metaKey || ev.ctrlKey)) return;
          ev.preventDefault();
          void runWorkflowDraft();
        });
        yamlEl?.addEventListener("input", () => {
          preferFreshAiDraft = false;
          syncDraftGoLabel();
        });
        document.getElementById("wf-new")?.addEventListener("click", () => {
          openEditor("create", starterYaml() + "\n", "global");
        });
        const mountHowtoDemo = (sampleKey, hostId, yaml) => {
          const host = document.getElementById(hostId);
          if (!host) return;
          const parsed = yamlToGraph(yaml);
          if (!parsed.ok) {
            host.innerHTML = `<p class="le-error">${escapeHtml(parsed.error || t("workflows.invalid"))}</p>`;
            return;
          }
          const prev = wfDemoCanvases.get(sampleKey);
          if (prev) prev.destroy();
          const api = mountWorkflowCanvas(host, {
            graph: parsed.graph,
            readOnly: true,
            labels: {
              readOnlyHint: t("workflows.howtoPreviewHint"),
              zoomLabel: t("workflows.canvasZoom"),
              zoomIn: t("workflows.canvasZoomIn"),
              zoomOut: t("workflows.canvasZoomOut"),
              zoomReset: t("workflows.canvasZoomReset"),
              zoomResetShort: t("workflows.canvasZoomResetShort"),
              runRunning: t("workflows.runBadgeRunning"),
              runOk: t("workflows.runBadgeOk"),
              runFail: t("workflows.runBadgeFail"),
              runPending: t("workflows.runBadgePending"),
            },
          });
          wfDemoCanvases.set(sampleKey, api);
        };
        mountHowtoDemo("complex", "wf-demo-complex", WORKFLOW_HOWTO_COMPLEX);
        mountHowtoDemo("branch", "wf-demo-branch", WORKFLOW_HOWTO_BRANCH);
        mountHowtoDemo("linear", "wf-demo-linear", WORKFLOW_HOWTO_LINEAR);
        mountHowtoDemo("docs", "wf-demo-docs", WORKFLOW_HOWTO_DOCS);
        mountHowtoDemo("deck", "wf-demo-deck", WORKFLOW_HOWTO_DECK);
        mountHowtoDemo("data-pipeline", "wf-demo-data-pipeline", WORKFLOW_HOWTO_DATA_PIPELINE);
        mountHowtoDemo("sql", "wf-demo-sql", WORKFLOW_HOWTO_SQL);
        mountHowtoDemo("web", "wf-demo-web", WORKFLOW_HOWTO_WEB);

        const DEMO_SAMPLES = [
          ["complex", WORKFLOW_HOWTO_COMPLEX],
          ["branch", WORKFLOW_HOWTO_BRANCH],
          ["linear", WORKFLOW_HOWTO_LINEAR],
          ["docs", WORKFLOW_HOWTO_DOCS],
          ["deck", WORKFLOW_HOWTO_DECK],
          ["data-pipeline", WORKFLOW_HOWTO_DATA_PIPELINE],
          ["sql", WORKFLOW_HOWTO_SQL],
          ["web", WORKFLOW_HOWTO_WEB],
        ];

        /** Show the saved demo_* copy under its sample card (not in the main list). */
        const renderDemoSaved = (sampleKey, w) => {
          const host = document.getElementById(`wf-saved-${sampleKey}`);
          if (!host) return;
          if (!w?.id) {
            host.hidden = true;
            host.innerHTML = "";
            return;
          }
          const acct = w.accountId || aid || "";
          const acctAttr = acct ? ` data-wf-account="${escapeHtml(acct)}"` : "";
          host.hidden = false;
          host.innerHTML = `<div class="wf-demo-saved-row">
            <span class="muted">${escapeHtml(t("workflows.howtoSavedCopy", { id: w.id }))}</span>
            <span class="row wf-howto-actions">
              <button type="button" data-demo-rerun="${escapeHtml(w.id)}"${acctAttr} ${aid ? "" : "disabled"}>${escapeHtml(
                t("workflows.howtoRunAgain"),
              )}</button>
              <button type="button" class="secondary" data-demo-remove="${escapeHtml(w.id)}"${acctAttr}>${escapeHtml(
                t("app.remove"),
              )}</button>
            </span>
          </div>`;
        };
        for (const [key, yaml] of DEMO_SAMPLES) {
          renderDemoSaved(key, demoById.get(yamlWorkflowId(yaml)) || null);
        }

        const showDemoRunPanel = (sampleKey, html) => {
          for (const key of ["complex", "branch", "linear", "docs", "deck", "data-pipeline", "sql", "web"]) {
            const other = document.getElementById(`wf-run-${key}`);
            if (other && key !== sampleKey) {
              other.hidden = true;
              other.innerHTML = "";
            }
          }
          const panel = document.getElementById(`wf-run-${sampleKey}`);
          if (!panel) return;
          panel.hidden = false;
          panel.innerHTML = html;
          panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
        };

        /**
         * Put demo under the profile (always disabled) and attended-run with live highlights.
         * @param {string} yaml
         * @param {string} sampleKey
         * @param {{ canvas?: { beginRun: () => void, clearRun: () => void, setNodeRunState: (id: string, s: string) => void } | null }} [opts]
         */
        const testDemoWorkflow = async (yaml, sampleKey, opts = {}) => {
          if (!aid) {
            showDemoRunPanel(
              sampleKey,
              `<p class="le-error">${escapeHtml(t("profile.pick"))}</p>`,
            );
            return;
          }
          const canvas = opts.canvas || wfDemoCanvases.get(sampleKey);
          canvas?.beginRun();
          const parsedId = yamlToGraph(yaml);
          const workflowId = parsedId.ok ? parsedId.graph.id : "";
          wfDemoLive = { sampleKey, workflowId };
          showDemoRunPanel(
            sampleKey,
            `<p class="wf-demo-run-status">${escapeHtml(t("workflows.howtoTestWorking"))}</p>
             <ul class="wf-demo-run-log"></ul>`,
          );
          /** Demos are practice-only — never persist enabled:true for keyword matching. */
          let yamlToPut = yaml.trim().replace(/\s*$/, "\n");
          if (isDemoWorkflowId(yamlWorkflowId(yamlToPut))) {
            if (/^enabled:\s*/m.test(yamlToPut)) {
              yamlToPut = yamlToPut.replace(/^enabled:\s*.*$/m, "enabled: false");
            } else {
              yamlToPut = yamlToPut.replace(/^(id:\s*\S+[^\n]*\n)/, "$1enabled: false\n");
            }
          }
          const put = await rpc("home.putWorkflow", { yaml: yamlToPut, accountId: aid });
          if (put.error) {
            canvas?.clearRun();
            wfDemoLive = null;
            showDemoRunPanel(
              sampleKey,
              `<p class="le-error">${escapeHtml(errMsg(put))}</p>`,
            );
            return;
          }
          const id = put.result?.id || workflowId;
          if (!id) {
            canvas?.clearRun();
            wfDemoLive = null;
            showDemoRunPanel(
              sampleKey,
              `<p class="le-error">${escapeHtml(t("workflows.invalid"))}</p>`,
            );
            return;
          }
          renderDemoSaved(sampleKey, {
            id,
            enabled: false,
            accountId: aid,
            source: "account",
          });
          demoById.set(id, { id, enabled: false, accountId: aid, source: "account" });
          wfDemoLive.workflowId = id;
          const statusEl = document.querySelector(`#wf-run-${sampleKey} .wf-demo-run-status`);
          if (statusEl) statusEl.textContent = t("workflows.howtoRunRunning", { id });

          const run = await rpc("home.runWorkflow", {
            accountId: aid,
            id,
            text: t("workflows.howtoTestInput"),
          });
          if (run.result?.runId) wfDemoLive.runId = run.result.runId;

          if (run.error) {
            wfDemoLive = null;
            showDemoRunPanel(
              sampleKey,
              `<p class="le-error">${escapeHtml(errMsg(run))}</p>
               <p class="muted">${escapeHtml(t("workflows.howtoTestSaved", { id }))}</p>`,
            );
            return;
          }
          const ok = run.result?.ok !== false;
          const results = Array.isArray(run.result?.results) ? run.result.results : [];
          // Ensure final node colors even if WS events were missed.
          for (const r of results) {
            if (r?.nodeId) canvas?.setNodeRunState(r.nodeId, r.ok === false ? "fail" : "ok");
          }
          const lines = results
            .map((r) => {
              const status = r.ok ? "ok" : "fail";
              const detail = r.detail || r.output || "";
              return `<li class="${r.ok ? "is-ok" : "is-fail"}"><code>${escapeHtml(r.nodeId || "")}</code> · ${escapeHtml(status)}${detail ? ` — ${escapeHtml(String(detail).slice(0, 160))}` : ""}</li>`;
            })
            .join("");
          const logSnap = document.querySelector(`#wf-run-${sampleKey} .wf-demo-run-log`);
          const liveLog = logSnap ? logSnap.innerHTML : "";
          showDemoRunPanel(
            sampleKey,
            `<p class="wf-demo-run-status ${ok ? "is-ok" : "is-fail"}">${escapeHtml(
              ok ? t("workflows.howtoTestOk", { id }) : t("workflows.howtoTestFail", { id }),
            )}</p>
            <p class="muted">${escapeHtml(t("workflows.howtoTestSaved", { id }))}</p>
            <p class="muted wf-demo-run-sub">${escapeHtml(t("workflows.howtoRunResults"))}</p>
            <ul class="wf-demo-run-log wf-test-results">${lines || liveLog}</ul>`,
          );
          wfDemoLive = null;
        };

        document.getElementById("wf-try-complex")?.addEventListener("click", () => {
          openEditor("create", WORKFLOW_HOWTO_COMPLEX.trim() + "\n", "account", { practiceDemo: true });
          setWfMsg(`<p class="muted">${escapeHtml(t("workflows.howtoLoadedComplex"))}</p>`);
        });
        document.getElementById("wf-try-branch")?.addEventListener("click", () => {
          openEditor("create", WORKFLOW_HOWTO_BRANCH.trim() + "\n", "account", { practiceDemo: true });
          setWfMsg(`<p class="muted">${escapeHtml(t("workflows.howtoLoaded"))}</p>`);
        });
        document.getElementById("wf-try-linear")?.addEventListener("click", () => {
          openEditor("create", WORKFLOW_HOWTO_LINEAR.trim() + "\n", "account", { practiceDemo: true });
          setWfMsg(`<p class="muted">${escapeHtml(t("workflows.howtoLoaded"))}</p>`);
        });
        document.getElementById("wf-try-docs")?.addEventListener("click", () => {
          openEditor("create", WORKFLOW_HOWTO_DOCS.trim() + "\n", "account", { practiceDemo: true });
          setWfMsg(`<p class="muted">${escapeHtml(t("workflows.howtoLoadedDocs"))}</p>`);
        });
        document.getElementById("wf-try-deck")?.addEventListener("click", () => {
          openEditor("create", WORKFLOW_HOWTO_DECK.trim() + "\n", "account", { practiceDemo: true });
          setWfMsg(`<p class="muted">${escapeHtml(t("workflows.howtoLoadedDeck"))}</p>`);
        });
        document.getElementById("wf-try-data-pipeline")?.addEventListener("click", () => {
          openEditor("create", WORKFLOW_HOWTO_DATA_PIPELINE.trim() + "\n", "account", {
            practiceDemo: true,
          });
          setWfMsg(`<p class="muted">${escapeHtml(t("workflows.howtoLoadedDataPipeline"))}</p>`);
        });
        document.getElementById("wf-try-sql")?.addEventListener("click", () => {
          if (!sqlToolsReady) {
            setWfMsg(`<p class="le-error">${escapeHtml(t("workflows.howtoSqlNeedDuckdb"))}</p>`);
            return;
          }
          openEditor("create", WORKFLOW_HOWTO_SQL.trim() + "\n", "account", { practiceDemo: true });
          setWfMsg(`<p class="muted">${escapeHtml(t("workflows.howtoLoadedSql"))}</p>`);
        });
        document.getElementById("wf-sql-install")?.addEventListener("click", async () => {
          systemTab = "files";
          await showView("system");
        });
        document.getElementById("wf-try-web")?.addEventListener("click", () => {
          openEditor("create", WORKFLOW_HOWTO_WEB.trim() + "\n", "account", { practiceDemo: true });
          setWfMsg(`<p class="muted">${escapeHtml(t("workflows.howtoLoadedWeb"))}</p>`);
        });
        document.getElementById("wf-test-complex")?.addEventListener("click", () => {
          testDemoWorkflow(WORKFLOW_HOWTO_COMPLEX, "complex");
        });
        document.getElementById("wf-test-branch")?.addEventListener("click", () => {
          testDemoWorkflow(WORKFLOW_HOWTO_BRANCH, "branch");
        });
        document.getElementById("wf-test-linear")?.addEventListener("click", () => {
          testDemoWorkflow(WORKFLOW_HOWTO_LINEAR, "linear");
        });
        document.getElementById("wf-test-docs")?.addEventListener("click", () => {
          testDemoWorkflow(WORKFLOW_HOWTO_DOCS, "docs");
        });
        document.getElementById("wf-test-deck")?.addEventListener("click", () => {
          testDemoWorkflow(WORKFLOW_HOWTO_DECK, "deck");
        });
        document.getElementById("wf-test-data-pipeline")?.addEventListener("click", () => {
          testDemoWorkflow(WORKFLOW_HOWTO_DATA_PIPELINE, "data-pipeline");
        });
        document.getElementById("wf-test-sql")?.addEventListener("click", () => {
          if (!sqlToolsReady) {
            setWfMsg(`<p class="le-error">${escapeHtml(t("workflows.howtoSqlNeedDuckdb"))}</p>`);
            return;
          }
          testDemoWorkflow(WORKFLOW_HOWTO_SQL, "sql");
        });
        document.getElementById("wf-test-web")?.addEventListener("click", () => {
          testDemoWorkflow(WORKFLOW_HOWTO_WEB, "web");
        });

        const sampleKeyForDemoId = (id) => {
          for (const [key, yaml] of DEMO_SAMPLES) {
            if (yamlWorkflowId(yaml) === id) return key;
          }
          return null;
        };
        document.querySelector(".wf-howto")?.addEventListener("click", async (ev) => {
          const btn =
            ev.target instanceof Element
              ? ev.target.closest("button[data-demo-rerun], button[data-demo-remove]")
              : null;
          if (!(btn instanceof HTMLButtonElement)) return;
          const acct = wfAccountParam(btn);
          const rerunId = btn.getAttribute("data-demo-rerun");
          const removeId = btn.getAttribute("data-demo-remove");
          if (rerunId) {
            const pair = DEMO_SAMPLES.find(([, yaml]) => yamlWorkflowId(yaml) === rerunId);
            if (pair) await testDemoWorkflow(pair[1], pair[0]);
            return;
          }
          if (removeId) {
            const ans = await rpc("home.removeWorkflow", { id: removeId, ...acct });
            if (ans.error) {
              setBanner(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
              return;
            }
            demoById.delete(removeId);
            const key = sampleKeyForDemoId(removeId);
            if (key) renderDemoSaved(key, null);
          }
        });

        yamlEl?.addEventListener("input", () => syncEditorPracticeMode());

        document.getElementById("wf-cancel")?.addEventListener("click", () => {
          closeEditor();
        });
        document.getElementById("wf-editor-close")?.addEventListener("click", () => {
          closeEditor();
        });
        editor?.addEventListener("click", (ev) => {
          if (ev.target === editor) closeEditor();
        });
        document.getElementById("reload-wf")?.addEventListener("click", async () => {
          const ans = await rpc("home.reloadWorkflows", {});
          if (ans.error) {
            setBanner(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
            return;
          }
          await showView("workflows");
        });
        document.getElementById("wf-validate")?.addEventListener("click", async () => {
          if (wfViewMode === "diagram") syncYamlFromCanvas();
          const yaml = yamlEl?.value || "";
          const ans = await rpc("home.validateWorkflow", { yaml });
          if (ans.error) {
            setWfMsg(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
            return;
          }
          if (ans.result?.ok) {
            setWfMsg(`<p class="muted">${escapeHtml(t("workflows.valid"))}: <code>${escapeHtml(ans.result.id || "")}</code></p>`);
          } else {
            setWfMsg(`<p class="le-error">${escapeHtml(ans.result?.error || t("workflows.invalid"))}</p>`);
          }
        });
        document.getElementById("wf-editor-try")?.addEventListener("click", async () => {
          if (wfViewMode === "diagram") syncYamlFromCanvas();
          const yaml = yamlEl?.value || "";
          const id = yamlWorkflowId(yaml);
          if (!isDemoWorkflowId(id)) {
            syncEditorPracticeMode();
            return;
          }
          const sampleKey = sampleKeyForDemoId(id) || "complex";
          await testDemoWorkflow(yaml, sampleKey, { canvas: canvasApi });
          setWfMsg(`<p class="muted">${escapeHtml(t("workflows.demoPracticeTried"))}</p>`);
        });
        document.getElementById("wf-save")?.addEventListener("click", async () => {
          if (wfViewMode === "diagram") syncYamlFromCanvas();
          const yaml = yamlEl?.value || "";
          const id = yamlWorkflowId(yaml);
          if (isDemoWorkflowId(id)) {
            setWfMsg(`<p class="le-error">${escapeHtml(t("workflows.demoNoSave"))}</p>`);
            syncEditorPracticeMode();
            return;
          }
          const scope = scopeEl?.value;
          const params =
            scope === "account" && aid
              ? { yaml, accountId: aid }
              : { yaml };
          const ans = await rpc("home.putWorkflow", params);
          if (ans.error) {
            setWfMsg(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
            return;
          }
          await showView("workflows");
        });
        el.querySelectorAll("[data-wf-edit]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const id = btn.getAttribute("data-wf-edit");
            const acct = wfAccountParam(btn);
            const ans = await rpc("home.getWorkflow", { id, ...acct });
            if (ans.error) {
              setBanner(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
              return;
            }
            openEditor(
              "edit",
              ans.result?.yaml || "",
              acct.accountId ? "account" : "global",
            );
            if (titleEl && id) {
              titleEl.textContent = `${t("workflows.editTitle")}: ${id}`;
            }
          });
        });
        el.querySelectorAll("[data-wf-toggle]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const id = btn.getAttribute("data-wf-toggle");
            const enabled = btn.getAttribute("data-en") === "1";
            const ans = await rpc("home.setWorkflowEnabled", {
              id,
              enabled,
              ...wfAccountParam(btn),
            });
            if (ans.error) {
              setBanner(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
              return;
            }
            await showView("workflows");
          });
        });
        el.querySelectorAll("[data-wf-run]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            if (!aid) {
              setBanner(`<p class="le-error">${escapeHtml(t("profile.pick"))}</p>`);
              return;
            }
            const id = btn.getAttribute("data-wf-run");
            const ans = await rpc("home.runWorkflow", { accountId: aid, id });
            if (ans.error) {
              setBanner(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
              return;
            }
            setBanner(
              `<p class="muted">${escapeHtml(t("workflows.runOnce"))}: <code>${escapeHtml(id || "")}</code></p>${pre(ans)}`,
            );
          });
        });
        el.querySelectorAll("[data-wf-remove]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const id = btn.getAttribute("data-wf-remove");
            const ans = await rpc("home.removeWorkflow", {
              id,
              ...wfAccountParam(btn),
            });
            if (ans.error) {
              setBanner(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
              return;
            }
            await showView("workflows");
          });
        });
        if (pendingWorkflowOpenId) {
          const openId = pendingWorkflowOpenId;
          pendingWorkflowOpenId = null;
          const editBtn = el.querySelector(`[data-wf-edit="${CSS.escape(openId)}"]`);
          if (editBtn instanceof HTMLElement) {
            editBtn.click();
          } else {
            const ans = await rpc("home.getWorkflow", {
              id: openId,
              ...(aid ? { accountId: aid } : {}),
            });
            if (!ans.error) {
              openEditor("edit", ans.result?.yaml || "", aid ? "account" : "global");
            }
          }
        }
        return;
      }
      return;
    }

    if (id === "automation") {
      const shell = (panel) =>
        `<h2>${escapeHtml(t("nav.skills"))}</h2><div class="page-tab-panel">${panel}</div>`;
      const wireTabs = () => {};
      const aid = accountId();
      {
        const [body, bundledAns] = await Promise.all([
          rpc("home.listSkills", {}),
          rpc("home.listBundledSkills", {}),
        ]);
        const skills = body.error ? [] : body.result?.skills || [];
        const listSkillsErr = body.error ? errMsg(body) : "";
        const sortBundled = (rows) =>
          [...rows].sort((a, b) => {
            const ba = a.bundle === "harness" ? 1 : 0;
            const bb = b.bundle === "harness" ? 1 : 0;
            if (ba !== bb) return ba - bb;
            return String(a.name || a.id || "").localeCompare(String(b.name || b.id || ""));
          });
        const bundledSkills = bundledAns.error
          ? []
          : sortBundled(
              Array.isArray(bundledAns.result?.skills) ? bundledAns.result.skills : [],
            );
        const bundledListHtml = bundledAns.error
          ? `<p class="le-error">${escapeHtml(errMsg(bundledAns) || t("skills.bundledUnavailable"))}</p>`
          : bundledSkills.length
            ? `<ul class="skill-clawhub-list">${bundledSkills
                .map((s) => {
                  const installRef = String(s.installRef || "");
                  const title = String(s.name || s.id || installRef);
                  const bundleKey =
                    s.bundle === "harness" ? "skills.bundledHarness" : "skills.bundledSample";
                  const desc = s.description
                    ? `<span class="muted skill-clawhub-desc">${escapeHtml(String(s.description))}</span>`
                    : "";
                  const installBtn = installRef
                    ? `<button type="button" data-bundled-install="${escapeHtml(installRef)}">${escapeHtml(t("skills.bundledInstall"))}</button>`
                    : "";
                  return `<li class="skill-clawhub-hit">
                  <div class="skill-clawhub-hit-info">
                    <strong>${escapeHtml(title)}</strong>
                    <span class="status-pill muted">${escapeHtml(t(bundleKey))}</span>
                    ${desc}
                    <code class="muted">${escapeHtml(String(s.id || ""))}</code>
                  </div>
                  <div class="row skill-clawhub-hit-actions">${installBtn}</div>
                </li>`;
                })
                .join("")}</ul>`
            : `<p class="muted">${escapeHtml(t("skills.bundledNone"))}</p>`;
        const initialInstallMsg = listSkillsErr
          ? `<p class="le-error">${escapeHtml(listSkillsErr)}</p>`
          : "";
        const cards = skills
          .map((s) => {
            const status = s.verified
              ? `<span class="status-pill ok">${escapeHtml(t("skills.verified"))}</span>`
              : `<span class="status-pill warn">${escapeHtml(t("skills.needsVerify"))}</span>`;
            const en = s.enabled
              ? `<span class="muted">${escapeHtml(t("skills.enabled"))}</span>`
              : `<span class="muted">${escapeHtml(t("skills.disabled"))}</span>`;
            return `<div class="card">
              <div class="prov-card-head">
                <strong>${escapeHtml(s.name || s.id)}</strong>
                ${status}
                ${en}
              </div>
              <div class="muted"><code>${escapeHtml(s.id)}</code></div>
              <div class="row">
                <button type="button" data-verify="${escapeHtml(s.id)}">${escapeHtml(t("skills.verify"))}</button>
                <button type="button" class="secondary" data-remove="${escapeHtml(s.id)}">${escapeHtml(t("app.remove"))}</button>
              </div>
            </div>`;
          })
          .join("");
        el.innerHTML = shell(`
          <div id="install-skill" class="skill-install">
            <div id="skill-install-msg" class="le-section-msg">${initialInstallMsg}</div>
            <section class="card skill-source" id="skill-source-howto">
              <h3>${escapeHtml(t("skills.howtoTitle"))}</h3>
              <p class="muted">${escapeHtml(t("skills.howtoHint"))}</p>
              <pre class="skill-howto-md" id="skill-howto-md"><code>${escapeHtml(SKILL_MD_HOWTO_EXAMPLE)}</code></pre>
            </section>
            <section class="card skill-source" id="skill-source-disk">
              <h3>${escapeHtml(t("skills.install"))}</h3>
              <p class="muted">${escapeHtml(t("skills.installHint"))}</p>
              <div id="skill-drop" class="skill-drop" tabindex="0" role="button" aria-label="${escapeHtml(t("skills.drop"))}">
                <p class="skill-drop-label" id="skill-drop-label">${escapeHtml(t("skills.drop"))}</p>
                <div class="row skill-drop-actions">
                  <button type="button" id="skill-browse-folder">${escapeHtml(t("skills.browseFolder"))}</button>
                  <button type="button" class="secondary" id="skill-browse-file">${escapeHtml(t("skills.browseFile"))}</button>
                </div>
              </div>
            </section>
            <section class="card skill-source" id="skill-source-bundled">
              <h3>${escapeHtml(t("skills.bundledTitle"))}</h3>
              <p class="muted">${escapeHtml(t("skills.bundledHint"))}</p>
              <div id="skill-bundled-results" class="skill-clawhub-results" aria-live="polite">${bundledListHtml}</div>
            </section>
            <section class="card skill-source" id="skill-source-clawhub">
              <h3>${escapeHtml(t("skills.clawhubTitle"))}</h3>
              <p class="muted">${escapeHtml(t("skills.clawhubHint"))}</p>
              <div class="row skill-clawhub-search-bar">
                <input id="skill-clawhub-query" type="search" placeholder="${escapeHtml(t("skills.clawhubSearchPlaceholder"))}" autocomplete="off" />
                <button type="button" id="skill-clawhub-search">${escapeHtml(t("skills.clawhubSearch"))}</button>
              </div>
              <div id="skill-clawhub-results" class="skill-clawhub-results" aria-live="polite"></div>
              <details class="skill-clawhub-paste" id="skill-clawhub-paste">
                <summary>${escapeHtml(t("skills.clawhubPaste"))}</summary>
                <form id="skill-clawhub-form" class="skill-clawhub-manual">
                  <label>${escapeHtml(t("skills.clawhubRef"))}
                    <input name="ref" required placeholder="owner/slug" autocomplete="off" />
                  </label>
                  <button type="submit">${escapeHtml(t("skills.installClawhub"))}</button>
                </form>
              </details>
            </section>
            <section class="card skill-source" id="skill-source-url">
              <h3>${escapeHtml(t("skills.urlTitle"))}</h3>
              <p class="muted">${escapeHtml(t("skills.urlHint"))}</p>
              <form id="skill-url-form" class="skill-url-form">
                <label>${escapeHtml(t("skills.urlRef"))}
                  <input name="ref" type="url" required placeholder="https://…/skill.zip or …/SKILL.md" autocomplete="off" />
                </label>
                <button type="submit">${escapeHtml(t("skills.installUrl"))}</button>
              </form>
            </section>
          </div>
          ${cards || `<p class='muted'>${escapeHtml(t("skills.none"))}</p>`}`);
        wireTabs();

        const msgBox = () => document.getElementById("skill-install-msg");
        const setInstallMsg = (html) => {
          const box = msgBox();
          if (box) box.innerHTML = html;
        };
        const installFromPath = async (ref) => {
          const path = String(ref || "").trim();
          if (!path) return;
          setInstallMsg(`<p class="muted">${escapeHtml(t("skills.installing"))}</p>`);
          const ans = await rpc("home.installSkill", { source: "path", ref: path });
          if (ans.error) {
            setInstallMsg(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
            return;
          }
          await showView("automation");
        };

        const drop = document.getElementById("skill-drop");
        const dropLabel = document.getElementById("skill-drop-label");
        const setDropActive = (on) => {
          drop?.classList.toggle("skill-drop--active", on);
          if (dropLabel) {
            dropLabel.textContent = on ? t("skills.dropActive") : t("skills.drop");
          }
        };

        drop?.addEventListener("dragenter", (ev) => {
          ev.preventDefault();
          setDropActive(true);
        });
        drop?.addEventListener("dragover", (ev) => {
          ev.preventDefault();
          if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy";
          setDropActive(true);
        });
        drop?.addEventListener("dragleave", (ev) => {
          if (ev.target === drop) setDropActive(false);
        });
        drop?.addEventListener("drop", (ev) => {
          ev.preventDefault();
          setDropActive(false);
          const files = ev.dataTransfer?.files;
          if (!files || files.length === 0) return;
          const path = pathFromDroppedFile(files[0]);
          if (!path) {
            setInstallMsg(
              `<p class="le-error">${escapeHtml(t("skills.pickerUnavailable"))}</p>`,
            );
            return;
          }
          void installFromPath(path);
        });

        document.getElementById("skill-browse-folder")?.addEventListener("click", async () => {
          if (!isTauriShell()) {
            setInstallMsg(
              `<p class="muted">${escapeHtml(t("skills.pickerUnavailable"))}</p>`,
            );
            return;
          }
          try {
            const picked = await tauriInvoke("pick_skill_folder");
            if (typeof picked === "string" && picked) await installFromPath(picked);
          } catch (err) {
            setInstallMsg(
              `<p class="le-error">${escapeHtml(err instanceof Error ? err.message : String(err))}</p>`,
            );
          }
        });
        document.getElementById("skill-browse-file")?.addEventListener("click", async () => {
          if (!isTauriShell()) {
            setInstallMsg(
              `<p class="muted">${escapeHtml(t("skills.pickerUnavailable"))}</p>`,
            );
            return;
          }
          try {
            const picked = await tauriInvoke("pick_skill_file");
            if (typeof picked === "string" && picked) await installFromPath(picked);
          } catch (err) {
            setInstallMsg(
              `<p class="le-error">${escapeHtml(err instanceof Error ? err.message : String(err))}</p>`,
            );
          }
        });

        const installRemote = async (source, ref) => {
          const value = String(ref || "").trim();
          if (!value) return;
          setInstallMsg(`<p class="muted">${escapeHtml(t("skills.installing"))}</p>`);
          const ans = await rpc("home.installSkill", { source, ref: value }, { timeoutMs: 90_000 });
          if (ans.error) {
            setInstallMsg(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
            return;
          }
          await showView("automation");
        };

        el.querySelectorAll("[data-bundled-install]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const ref = btn.getAttribute("data-bundled-install");
            if (!ref) return;
            btn.setAttribute("disabled", "true");
            await installRemote("bundled", ref);
          });
        });

        const clawhubResults = document.getElementById("skill-clawhub-results");
        const runClawhubSearch = async () => {
          const q = /** @type {HTMLInputElement|null} */ (document.getElementById("skill-clawhub-query"))
            ?.value?.trim();
          if (!clawhubResults) return;
          if (!q) {
            clawhubResults.innerHTML = `<p class="muted">${escapeHtml(t("skills.clawhubQueryRequired"))}</p>`;
            return;
          }
          clawhubResults.innerHTML = `<p class="muted">${escapeHtml(t("app.working"))}</p>`;
          try {
            const ans = await rpc("home.searchClawHubSkills", { query: q, limit: 20 }, {
              timeoutMs: 30_000,
            });
            if (ans.error) {
              clawhubResults.innerHTML = `<p class="le-error">${escapeHtml(errMsg(ans) || "failed")}</p>`;
              return;
            }
            const skills = Array.isArray(ans.result?.skills) ? ans.result.skills : [];
            if (!skills.length) {
              clawhubResults.innerHTML = `<p class="muted">${escapeHtml(t("skills.clawhubNoResults"))}</p>`;
              return;
            }
            clawhubResults.innerHTML = `<ul class="skill-clawhub-list">${skills
              .map((s) => {
                const ref = String(s.ref || (s.ownerHandle ? `${s.ownerHandle}/${s.slug}` : s.slug) || "");
                const title = s.ownerHandle
                  ? `${s.ownerHandle}/${s.name || s.slug}`
                  : String(s.name || s.slug || ref);
                const desc = s.description
                  ? `<span class="muted skill-clawhub-desc">${escapeHtml(s.description)}</span>`
                  : "";
                const open = s.url
                  ? `<a class="muted" href="${escapeHtml(s.url)}" target="_blank" rel="noopener">${escapeHtml(t("skills.clawhubOpen"))}</a>`
                  : "";
                return `<li class="skill-clawhub-hit">
                  <div class="skill-clawhub-hit-info">
                    <strong>${escapeHtml(title)}</strong>
                    ${desc}
                    <code class="muted">${escapeHtml(ref)}</code>
                  </div>
                  <div class="row skill-clawhub-hit-actions">
                    ${open}
                    <button type="button" data-clawhub-install="${escapeHtml(ref)}">${escapeHtml(t("skills.installClawhub"))}</button>
                  </div>
                </li>`;
              })
              .join("")}</ul>`;
            clawhubResults.querySelectorAll("[data-clawhub-install]").forEach((btn) => {
              btn.addEventListener("click", async () => {
                const ref = btn.getAttribute("data-clawhub-install");
                if (!ref) return;
                btn.setAttribute("disabled", "true");
                await installRemote("clawhub", ref);
              });
            });
          } catch (e) {
            clawhubResults.innerHTML = `<p class="le-error">${escapeHtml(
              e instanceof Error ? e.message : String(e),
            )}</p>`;
          }
        };
        document.getElementById("skill-clawhub-search")?.addEventListener("click", () => {
          void runClawhubSearch();
        });
        document.getElementById("skill-clawhub-query")?.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            void runClawhubSearch();
          }
        });

        document.getElementById("skill-clawhub-form")?.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const fd = new FormData(/** @type {HTMLFormElement} */ (ev.target));
          await installRemote("clawhub", fd.get("ref"));
        });
        document.getElementById("skill-url-form")?.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const fd = new FormData(/** @type {HTMLFormElement} */ (ev.target));
          await installRemote("url", fd.get("ref"));
        });

        el.querySelectorAll("[data-verify]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const ans = await rpc("home.verifySkill", { id: btn.getAttribute("data-verify") });
            if (ans.error) {
              setInstallMsg(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
              return;
            }
            await showView("automation");
          });
        });
        el.querySelectorAll("[data-remove]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const ans = await rpc("home.removeSkill", { id: btn.getAttribute("data-remove") });
            if (ans.error) {
              setInstallMsg(`<p class="le-error">${escapeHtml(errMsg(ans))}</p>`);
              return;
            }
            await showView("automation");
          });
        });
        return;
      }
      return;
    }


    if (id === "system") {
      const tab = (tabId, labelKey) =>
        `<button type="button" role="tab" class="page-tab${systemTab === tabId ? " active" : ""}" data-system-tab="${tabId}" aria-selected="${
          systemTab === tabId ? "true" : "false"
        }">${escapeHtml(t(labelKey))}</button>`;
      const tabsHtml = `<div class="page-tabs" role="tablist">
        ${tab("profiles", "nav.profiles")}
        ${tab("files", "nav.artifacts")}
        ${tab("health", "nav.doctor")}
        ${tab("machine", "nav.advanced")}
      </div>`;
      const shell = (panel) =>
        `<h2>${escapeHtml(t("nav.system"))}</h2>${tabsHtml}<div class="page-tab-panel">${panel}</div>`;
      const wireTabs = () => {
        el.querySelectorAll("[data-system-tab]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const next = btn.getAttribute("data-system-tab");
            if (
              next !== "profiles" &&
              next !== "files" &&
              next !== "health" &&
              next !== "machine"
            ) {
              return;
            }
            if (next === systemTab) return;
            systemTab = next;
            await showView("system");
          });
        });
      };

      if (systemTab === "profiles") {
        await renderSystemProfilesPanel(el, shell, wireTabs, accounts, aid);
        return;
      }

      if (systemTab === "files") {
        if (!aid) {
          el.innerHTML = shell(`<p>${escapeHtml(t("profile.pick"))}</p>`);
          wireTabs();
          return;
        }
        const [body, exportSt, sqlSt] = await Promise.all([
          rpc("home.listArtifacts", { accountId: aid }),
          rpc("home.getDocumentExportStatus", {}).catch(() => null),
          rpc("home.getLocalSqlStatus", {}).catch(() => null),
        ]);
        if (body.error) {
          el.innerHTML = shell(
            `<p class="muted">${escapeHtml(t("artifacts.hint"))}</p><p class="le-error">${escapeHtml(errMsg(body) || t("artifacts.loadFailed"))}</p>`,
          );
          wireTabs();
          return;
        }
        const arts = body.result?.artifacts || [];
        const lo = exportSt?.result || {};
        const loRuntime = lo.libreOfficeRuntime || "missing";
        const loReady = loRuntime === "ready";
        const loDownloading = loRuntime === "downloading";
        const loFailed = loRuntime === "failed";
        const loHint =
          lo.libreOfficeInstallHint ||
          "brew install --cask libreoffice   # or download https://www.libreoffice.org/download/";
        const loBadge = loReady
          ? `<span class="pill ok">${escapeHtml(t("artifacts.loReady"))}</span>`
          : loDownloading
            ? `<span class="pill warn">${escapeHtml(t("artifacts.loDownloading"))}</span>`
            : loFailed
              ? `<span class="pill warn">${escapeHtml(t("artifacts.loFailed"))}</span>`
              : `<span class="pill warn">${escapeHtml(t("artifacts.loMissing"))}</span>`;
        const loStatusNote = loReady
          ? t("artifacts.loReadyNote", {
              version: lo.versionLine || t("artifacts.loReadyGeneric"),
            })
          : loDownloading
            ? t("artifacts.loDownloadingNote")
            : loFailed
              ? t("artifacts.loFailedNote")
              : t("artifacts.loMissingNote");
        const dl = lo.download || {};
        const recv = Number(dl.bytesReceived) || 0;
        const tot = Number(dl.bytesTotal) || Number(lo.approxBytes) || 0;
        const fmtBytes = (n) => {
          if (!n || n < 1024) return `${n || 0} B`;
          if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
          return `${(n / (1024 * 1024)).toFixed(1)} MB`;
        };
        const progressLine =
          loDownloading && tot > 0
            ? `<p class="muted" id="artifacts-lo-progress">${escapeHtml(
                t("artifacts.loProgress", {
                  received: fmtBytes(recv),
                  total: fmtBytes(tot),
                }),
              )}</p>`
            : loDownloading
              ? `<p class="muted" id="artifacts-lo-progress">${escapeHtml(fmtBytes(recv))}…</p>`
              : "";
        const actionBtns = loReady
          ? `<button type="button" class="ghost" id="artifacts-lo-refresh">${escapeHtml(t("artifacts.loRefresh"))}</button>`
          : loDownloading
            ? `<button type="button" class="secondary" id="artifacts-lo-cancel">${escapeHtml(t("artifacts.loCancel"))}</button>
               <button type="button" class="ghost" id="artifacts-lo-refresh" style="margin-left:0.5rem">${escapeHtml(t("artifacts.loRefresh"))}</button>`
            : `<button type="button" class="primary" id="artifacts-lo-install">${escapeHtml(t("artifacts.loInstall"))}</button>
               <button type="button" class="ghost" id="artifacts-lo-notnow" style="margin-left:0.5rem">${escapeHtml(t("artifacts.loNotNow"))}</button>
               <button type="button" class="ghost" id="artifacts-lo-refresh" style="margin-left:0.5rem">${escapeHtml(t("artifacts.loRefresh"))}</button>`;
        const loCard = `<div class="card" id="artifacts-lo-card" style="margin:0.75rem 0 1.25rem">
            <div class="card-row" style="align-items:center;gap:0.75rem;margin-bottom:0.5rem">
              <strong>${escapeHtml(t("artifacts.loTitle"))}</strong>
              ${loBadge}
            </div>
            <p class="muted" style="margin:0 0 0.5rem">${escapeHtml(lo.whyText || t("artifacts.loWhy"))}</p>
            <p class="muted" style="margin:0 0 0.5rem">${escapeHtml(loStatusNote)}</p>
            ${lo.lastError && loFailed ? `<p class="le-error" style="margin:0 0 0.5rem">${escapeHtml(String(lo.lastError).slice(0, 240))}</p>` : ""}
            ${progressLine}
            <div class="row" style="margin:0.5rem 0">${actionBtns}</div>
            ${
              loReady
                ? ""
                : `<p class="muted" style="margin:0.75rem 0 0.5rem">${escapeHtml(t("artifacts.loInstallNote"))}</p>
            <code id="artifacts-lo-hint" style="display:block;user-select:all;word-break:break-all">${escapeHtml(loHint)}</code>
            <button type="button" class="ghost" id="artifacts-lo-copy" style="margin-top:0.5rem">${escapeHtml(t("artifacts.loCopyHint"))}</button>`
            }
          </div>`;
        const sql = sqlSt?.result || {};
        const sqlRuntime = sql.localSqlRuntime || "missing";
        const sqlReady = sqlRuntime === "ready";
        const sqlDownloading = sqlRuntime === "downloading";
        const sqlCancelled =
          sqlRuntime === "failed" &&
          /localsql_cancelled|cancelled/i.test(String(sql.lastError || ""));
        const sqlFailed = sqlRuntime === "failed" && !sqlCancelled;
        const sqlBadge = sqlReady
          ? `<span class="pill ok">${escapeHtml(t("artifacts.sqlReady"))}</span>`
          : sqlDownloading
            ? `<span class="pill warn">${escapeHtml(t("artifacts.sqlDownloading"))}</span>`
            : sqlCancelled
              ? `<span class="pill muted">${escapeHtml(t("artifacts.sqlCancelled"))}</span>`
              : sqlFailed
                ? `<span class="pill warn">${escapeHtml(t("artifacts.sqlFailed"))}</span>`
                : `<span class="pill muted">${escapeHtml(t("artifacts.sqlMissing"))}</span>`;
        const sqlStatusNote = sqlReady
          ? t("artifacts.sqlReadyNote", {
              version: sql.versionLine || t("artifacts.sqlReadyGeneric"),
            })
          : sqlDownloading
            ? t("artifacts.sqlDownloadingNote")
            : sqlCancelled
              ? t("artifacts.sqlCancelledNote")
              : sqlFailed
                ? t("artifacts.sqlFailedNote")
                : t("artifacts.sqlMissingNote");
        const sqlDl = sql.download || {};
        const sqlRecv = Number(sqlDl.bytesReceived) || 0;
        const sqlTot =
          Number(sqlDl.bytesTotal) || Number(sql.approxBytes) || 0;
        const sqlProgressLine =
          sqlDownloading && sqlTot > 0
            ? `<p class="muted" id="artifacts-sql-progress">${escapeHtml(
                t("artifacts.sqlProgress", {
                  received: fmtBytes(sqlRecv),
                  total: fmtBytes(sqlTot),
                }),
              )}</p>`
            : sqlDownloading
              ? `<p class="muted" id="artifacts-sql-progress">${escapeHtml(fmtBytes(sqlRecv))}…</p>`
              : "";
        const sqlBtns = sqlReady
          ? `<button type="button" class="ghost" id="artifacts-sql-refresh">${escapeHtml(t("artifacts.sqlRefresh"))}</button>`
          : sqlDownloading
            ? `<button type="button" class="secondary" id="artifacts-sql-cancel">${escapeHtml(t("artifacts.sqlCancel"))}</button>
               <button type="button" class="ghost" id="artifacts-sql-refresh" style="margin-left:0.5rem">${escapeHtml(t("artifacts.sqlRefresh"))}</button>`
            : `<button type="button" class="primary" id="artifacts-sql-install">${escapeHtml(t("artifacts.sqlInstall"))}</button>
               <button type="button" class="ghost" id="artifacts-sql-refresh" style="margin-left:0.5rem">${escapeHtml(t("artifacts.sqlRefresh"))}</button>`;
        const sqlToolsNote = sqlReady
          ? t("artifacts.sqlToolsReady")
          : t("artifacts.sqlToolsAbsent");
        const sqlEnvHint = "export ENVOYHOME_DUCKDB=/absolute/path/to/duckdb";
        const sqlCard = `<div class="card" id="artifacts-sql-card" style="margin:0 0 1.25rem">
            <div class="card-row" style="align-items:center;gap:0.75rem;margin-bottom:0.5rem">
              <strong>${escapeHtml(t("artifacts.sqlTitle"))}</strong>
              ${sqlBadge}
            </div>
            <p class="muted" style="margin:0 0 0.5rem">${escapeHtml(t("artifacts.sqlWhy"))}</p>
            <p class="muted" style="margin:0 0 0.5rem">${escapeHtml(sqlStatusNote)}</p>
            ${
              sqlReady
                ? ""
                : `<p class="muted" style="margin:0 0 0.5rem">${escapeHtml(t("artifacts.dataPreferJoinNeed"))}</p>`
            }
            <p class="muted" style="margin:0 0 0.5rem">${escapeHtml(sqlToolsNote)}</p>
            <p class="muted" style="margin:0 0 0.5rem">${escapeHtml(sql.localSqlInstallHint || t("artifacts.sqlHint"))}</p>
            ${
              (sqlFailed || sqlCancelled) && sql.lastError
                ? `<p class="le-error" style="margin:0 0 0.5rem">${escapeHtml(String(sql.lastError).slice(0, 240))}</p>`
                : ""
            }
            ${sqlProgressLine}
            <div class="row" style="margin:0.5rem 0">${sqlBtns}</div>
            ${
              sqlReady
                ? ""
                : `<p class="muted" style="margin:0.75rem 0 0.5rem">${escapeHtml(t("artifacts.sqlInstallNote"))}</p>
            <code id="artifacts-sql-hint" style="display:block;user-select:all;word-break:break-all">${escapeHtml(sqlEnvHint)}</code>
            <button type="button" class="ghost" id="artifacts-sql-copy" style="margin-top:0.5rem">${escapeHtml(t("artifacts.sqlCopyHint"))}</button>`
            }
          </div>`;
        const formatWhen = (iso) => {
          if (!iso) return "";
          const d = new Date(iso);
          if (Number.isNaN(d.getTime())) return String(iso).slice(0, 19).replace("T", " ");
          return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
        };
        const fileLabel = (path) => {
          const p = String(path || "");
          const slash = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
          return slash >= 0 ? p.slice(slash + 1) : p || t("artifacts.unnamed");
        };
        const rows = arts.length
          ? `<ul class="sys-list" id="art-list">${arts
              .map(
                (a) => `<li class="sys-row">
                  <div class="sys-row-main">
                    <span class="sys-row-title">${escapeHtml(fileLabel(a.path || a.id))}</span>
                    <span class="sys-row-meta muted">${escapeHtml(a.path || a.id || "")}${
                      a.createdAt ? ` · ${escapeHtml(formatWhen(a.createdAt))}` : ""
                    }</span>
                  </div>
                  <button type="button" class="secondary" data-path="${escapeHtml(a.path || "")}">${escapeHtml(t("artifacts.open"))}</button>
                </li>`,
              )
              .join("")}</ul>`
          : `<p class="muted sys-empty">${escapeHtml(t("artifacts.none"))}</p>`;
        const preferStrip = `<div class="card artifacts-prefer-strip" style="margin:0.75rem 0 1rem">
            <strong>${escapeHtml(t("artifacts.dataPreferTitle"))}</strong>
            <p class="muted" style="margin:0.4rem 0 0.65rem">${escapeHtml(t("artifacts.dataPreferStrip"))}</p>
            <div class="row" style="flex-wrap:wrap;gap:0.5rem">
              <button type="button" class="secondary" id="artifacts-browse-tables">${escapeHtml(t("artifacts.dataBrowseTables"))}</button>
              <button type="button" class="secondary" id="artifacts-browse-charts">${escapeHtml(t("artifacts.dataBrowseCharts"))}</button>
            </div>
            ${
              sqlReady
                ? ""
                : `<p class="muted" style="margin:0.65rem 0 0">${escapeHtml(t("artifacts.dataPreferJoinNeed"))}</p>`
            }
          </div>`;
        el.innerHTML = shell(`
          <h3>${escapeHtml(t("artifacts.title"))}</h3>
          <p class="muted">${escapeHtml(t("artifacts.hint"))}</p>
          ${preferStrip}
          ${loCard}
          ${sqlCard}
          <h4 class="muted" style="margin:1rem 0 0.5rem">${escapeHtml(t("artifacts.dataResultsTitle"))}</h4>
          <div id="artifacts-data-browse"></div>
          ${rows}
          <div id="art-url" class="sys-link-panel" hidden></div>`);
        wireTabs();
        const renderSandboxBrowse = async (relPath) => {
          const host = document.getElementById("artifacts-data-browse");
          if (!host) return;
          const body = await rpc("home.listSandboxEntries", {
            accountId: aid,
            path: relPath,
          });
          if (body.error) {
            host.innerHTML = `<p class="le-error">${escapeHtml(errMsg(body) || t("artifacts.dataBrowseFailed"))}</p>`;
            return;
          }
          const entries = Array.isArray(body.result?.entries) ? body.result.entries : [];
          const files = entries.filter((e) => e && e.kind !== "dir");
          if (!files.length) {
            host.innerHTML = `<p class="muted">${escapeHtml(t("artifacts.dataBrowseEmpty"))}</p>`;
            return;
          }
          host.innerHTML = `<p class="muted" style="margin:0 0 0.4rem">${escapeHtml(relPath)}/</p>
            <ul class="sys-list sys-list-compact">${files
              .slice(0, 24)
              .map(
                (e) => `<li class="sys-row">
                  <div class="sys-row-main">
                    <span class="sys-row-title">${escapeHtml(e.name || fileLabel(e.path))}</span>
                    <span class="sys-row-meta muted">${escapeHtml(e.path || "")}</span>
                  </div>
                  <button type="button" class="secondary" data-path="${escapeHtml(e.path || "")}">${escapeHtml(t("artifacts.open"))}</button>
                </li>`,
              )
              .join("")}</ul>`;
          host.querySelectorAll("[data-path]").forEach((btn) => {
            btn.addEventListener("click", async () => {
              const path = btn.getAttribute("data-path");
              if (!path) return;
              await openArtifactViewer({ accountId: aid, path, forceModal: true });
            });
          });
        };
        document.getElementById("artifacts-browse-tables")?.addEventListener("click", () => {
          void renderSandboxBrowse("output/tables");
        });
        document.getElementById("artifacts-browse-charts")?.addEventListener("click", () => {
          void renderSandboxBrowse("output/charts");
        });
        document.getElementById("artifacts-lo-copy")?.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(loHint);
            showToast(t("artifacts.loHintCopied"), "ok");
          } catch {
            showToast(t("artifacts.copyFailed"), "err");
          }
        });
        document.getElementById("artifacts-lo-refresh")?.addEventListener("click", async () => {
          await showView("system");
        });
        document.getElementById("artifacts-lo-install")?.addEventListener("click", async () => {
          const ans = await rpc("home.installLibreOffice", {});
          if (ans.error) {
            showToast(errMsg(ans) || t("artifacts.loadFailed"), "err");
            return;
          }
          await showView("system");
        });
        document.getElementById("artifacts-lo-cancel")?.addEventListener("click", async () => {
          await rpc("home.cancelLibreOfficeInstall", {});
          await showView("system");
        });
        document.getElementById("artifacts-lo-notnow")?.addEventListener("click", async () => {
          await rpc("home.setLibreOfficeInstallPreference", { declined: true, auto: false });
          await showView("system");
        });
        document.getElementById("artifacts-sql-copy")?.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(sqlEnvHint);
            showToast(t("artifacts.sqlHintCopied"), "ok");
          } catch {
            showToast(t("artifacts.copyFailed"), "err");
          }
        });
        document.getElementById("artifacts-sql-refresh")?.addEventListener("click", async () => {
          await showView("system");
        });
        document.getElementById("artifacts-sql-install")?.addEventListener("click", async () => {
          const ans = await rpc("home.installLocalSql", {});
          if (ans.error) {
            showToast(errMsg(ans) || t("artifacts.loadFailed"), "err");
            return;
          }
          await showView("system");
        });
        document.getElementById("artifacts-sql-cancel")?.addEventListener("click", async () => {
          await rpc("home.cancelLocalSqlInstall", {});
          await showView("system");
        });
        if (loDownloading || sqlDownloading) {
          setTimeout(() => {
            if (systemTab === "files") void showView("system");
          }, 2000);
        }
        el.querySelectorAll("[data-path]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const path = btn.getAttribute("data-path");
            if (!path) return;
            // Mesh-first: open over home.* in-app (EnvoyMesh libraryRead peer).
            // Signed HTTP URL is optional (LAN/tunnel) — not required for open.
            await openArtifactViewer({ accountId: aid, path, forceModal: true });
          });
        });
        return;
      }

      if (systemTab === "health") {
        const body = await rpc("home.doctor", {});
        let supervised = null;
        try {
          const invoke = globalThis.__TAURI__?.core?.invoke;
          if (typeof invoke === "function") supervised = await invoke("daemon_status");
        } catch {
          supervised = null;
        }
        if (body.error) {
          el.innerHTML = shell(
            `<p class="muted">${escapeHtml(t("doctor.hint"))}</p><p class="le-error">${escapeHtml(errMsg(body) || t("doctor.loadFailed"))}</p>`,
          );
          wireTabs();
          return;
        }
        const ok = body.result?.ok === true;
        const issues = Array.isArray(body.result?.issues) ? body.result.issues : [];
        const fixableIds = issues.filter((i) => i.fixable).map((i) => i.id);
        const sevClass = (s) => {
          if (s === "error") return "bad";
          if (s === "warn") return "warn";
          return "ok";
        };
        const sevLabel = (s) => {
          if (s === "error") return t("doctor.sevError");
          if (s === "warn") return t("doctor.sevWarn");
          return t("doctor.sevInfo");
        };
        const summary = ok
          ? `<p class="sys-health-summary"><span class="status-pill ok">${escapeHtml(t("doctor.allClear"))}</span></p>`
          : `<p class="sys-health-summary"><span class="status-pill bad">${escapeHtml(
              t("doctor.issueCount", { count: String(issues.length) }),
            )}</span></p>`;
        const superviseRow =
          supervised && typeof supervised === "object"
            ? `<div class="sys-supervise muted">
                <span class="status-pill ${supervised.running ? "ok" : "bad"}">${escapeHtml(
                  supervised.running ? t("doctor.daemonRunning") : t("doctor.daemonStopped"),
                )}</span>
                ${supervised.pid != null ? `<span>${escapeHtml(t("doctor.daemonPid", { pid: String(supervised.pid) }))}</span>` : ""}
              </div>`
            : "";
        const issueRows = issues.length
          ? `<ul class="sys-list" id="doctor-issues">${issues
              .map(
                (i) => `<li class="sys-row">
                  <div class="sys-row-main">
                    <span class="sys-row-title">
                      <span class="status-pill ${sevClass(i.severity)}">${escapeHtml(sevLabel(i.severity))}</span>
                      ${escapeHtml(i.message || i.id || "")}
                    </span>
                    <span class="sys-row-meta muted">${escapeHtml(i.id || "")}${
                      i.fixable ? ` · ${escapeHtml(t("doctor.fixable"))}` : ""
                    }</span>
                  </div>
                </li>`,
              )
              .join("")}</ul>`
          : `<p class="muted sys-empty">${escapeHtml(t("doctor.noIssues"))}</p>`;
        const fixBtn = fixableIds.length
          ? `<button type="button" id="fix-safe">${escapeHtml(t("doctor.apply"))}</button>`
          : "";
        el.innerHTML = shell(`
          <h3>${escapeHtml(t("doctor.title"))}</h3>
          <p class="muted">${escapeHtml(t("doctor.hint"))}</p>
          ${summary}
          ${superviseRow}
          ${issueRows}
          <div class="row sys-health-actions">${fixBtn}<span id="doctor-fix-status" class="muted"></span></div>`);
        wireTabs();
        document.getElementById("fix-safe")?.addEventListener("click", async () => {
          const statusEl = document.getElementById("doctor-fix-status");
          const btn = document.getElementById("fix-safe");
          if (btn) btn.disabled = true;
          if (statusEl) statusEl.textContent = t("doctor.fixing");
          const ans = await rpc("home.doctorFix", { issueIds: fixableIds });
          if (btn) btn.disabled = false;
          if (ans.error) {
            if (statusEl) statusEl.textContent = "";
            showToast(errMsg(ans) || t("doctor.fixFailed"), "err");
            return;
          }
          const fixed = ans.result?.fixed || [];
          const failed = ans.result?.failed || [];
          showToast(
            t("doctor.fixResult", {
              fixed: String(fixed.length),
              failed: String(failed.length),
            }),
            failed.length ? "err" : "ok",
          );
          await showView("system");
        });
        return;
      }

      // machine
      {
        const status = await rpc("home.getServiceStatus");
        const health = await rpc("home.health");
        const grantsBody = aid
          ? await rpc("home.listGrants", { accountId: aid }).catch(() => ({ result: { grants: [] } }))
          : { result: { grants: [] } };
        const grants = grantsBody.result?.grants || [];
        const h = health.result || {};
        const svc = status.result || {};
        const formatWhen = (iso) => {
          if (!iso) return "";
          const d = new Date(iso);
          if (Number.isNaN(d.getTime())) return String(iso).slice(0, 19).replace("T", " ");
          return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
        };
        const formatUptime = (sec) => {
          const n = Number(sec);
          if (!Number.isFinite(n) || n < 0) return "—";
          if (n < 60) return t("advanced.uptimeSec", { n: String(Math.floor(n)) });
          if (n < 3600) return t("advanced.uptimeMin", { n: String(Math.floor(n / 60)) });
          const hours = Math.floor(n / 3600);
          const mins = Math.floor((n % 3600) / 60);
          return t("advanced.uptimeHour", { h: String(hours), m: String(mins) });
        };
        const managerLabel = (m) => {
          if (m === "launchd") return t("advanced.managerLaunchd");
          if (m === "systemd") return t("advanced.managerSystemd");
          if (m === "none" || !m) return t("advanced.managerNone");
          return String(m);
        };
        const dlRow = (label, valueHtml) =>
          `<div class="sys-dl-row"><dt>${escapeHtml(label)}</dt><dd>${valueHtml}</dd></div>`;

        const grantRows = grants.length
          ? `<ul class="sys-list">${grants
              .map((g) => {
                const title = g.summary || g.tool || g.id;
                const bits = [
                  g.objectId ? String(g.objectId) : "",
                  g.desiredState ? String(g.desiredState) : "",
                  g.expiresAt
                    ? t("advanced.grantExpires", { at: formatWhen(g.expiresAt) })
                    : t("advanced.grantNoExpiry"),
                ].filter(Boolean);
                return `<li class="sys-row" data-grant="${escapeHtml(g.id)}">
                  <div class="sys-row-main">
                    <span class="sys-row-title">${escapeHtml(title)}</span>
                    <span class="sys-row-meta muted">${escapeHtml(bits.join(" · "))}</span>
                  </div>
                  <button type="button" class="secondary" data-revoke-grant="${escapeHtml(g.id)}">${escapeHtml(t("approvals.revokeGrant"))}</button>
                </li>`;
              })
              .join("")}</ul>`
          : `<p class="muted sys-empty">${escapeHtml(aid ? t("approvals.noGrants") : t("profile.pick"))}</p>`;

        const eventRows = liveEvents.length
          ? `<ul class="sys-list sys-list-compact">${liveEvents
              .slice(0, 8)
              .map(
                (ev) => `<li class="sys-row">
                  <div class="sys-row-main">
                    <span class="sys-row-title">${escapeHtml(ev.event || t("advanced.eventUnknown"))}</span>
                    <span class="sys-row-meta muted">${escapeHtml(formatWhen(ev.at))}</span>
                  </div>
                </li>`,
              )
              .join("")}</ul>`
          : `<p class="muted sys-empty">${escapeHtml(t("advanced.eventsNone"))}</p>`;

        const healthOk = h.ok !== false && !health.error;
        const svcInstalled = svc.installed === true;
        const svcRunning = svc.running === true;
        const publicUrl = h.publicBaseUrl ? String(h.publicBaseUrl) : "";

        el.innerHTML = shell(`
          <h3>${escapeHtml(t("advanced.title"))}</h3>
          <p class="muted">${escapeHtml(t("advanced.hint"))}</p>

          <section class="sys-section">
            <h4>${escapeHtml(t("setupGuide.title"))}</h4>
            <p class="muted">${escapeHtml(t("setupGuide.settingsHint"))}</p>
            <button type="button" class="secondary" id="open-setup-guide">${escapeHtml(t("setupGuide.openCta"))}</button>
          </section>

          <section class="sys-section">
            <h4>${escapeHtml(t("appUpdate.title"))}</h4>
            <p class="muted">${escapeHtml(t("appUpdate.hint"))}</p>
            <p class="muted">${escapeHtml(t("appUpdate.installedLabel"))} <code id="app-update-current">—</code></p>
            <div class="row sys-health-actions">
              <button type="button" class="secondary" id="app-update-check">${escapeHtml(t("appUpdate.check"))}</button>
              <button type="button" class="ghost" id="app-update-open-releases">${escapeHtml(t("appUpdate.openReleases"))}</button>
            </div>
            <p id="app-update-status" class="muted"></p>
          </section>

          <section class="sys-section">
            <h4>${escapeHtml(t("advanced.connectionTitle"))}</h4>
            <p class="muted">${escapeHtml(t("advanced.connectionHint"))}</p>
            <label class="sys-field">${escapeHtml(t("advanced.wsUrl"))}
              <input id="ws" value="${escapeHtml(wsUrl())}" autocomplete="off" spellcheck="false" />
            </label>
            <button type="button" id="save-ws">${escapeHtml(t("advanced.saveReconnect"))}</button>
          </section>

          <section class="sys-section" id="listen-card">
            <h4>${escapeHtml(t("advanced.listen"))}</h4>
            <p class="muted">${escapeHtml(t("advanced.listenHint"))}</p>
            <p class="sys-health-summary">
              <span class="status-pill ${healthOk ? "ok" : "bad"}">${escapeHtml(
                healthOk ? t("advanced.daemonOk") : t("advanced.daemonBad"),
              )}</span>
            </p>
            <dl class="sys-dl">
              ${dlRow(t("advanced.wsPort"), `<code>wsPort ${escapeHtml(String(h.wsPort ?? "—"))}</code>`)}
              ${dlRow(t("advanced.httpPort"), `<code>httpPort ${escapeHtml(String(h.httpPort ?? "—"))}</code>`)}
              ${dlRow(
                t("advanced.publicBaseUrl"),
                publicUrl
                  ? `<code>${escapeHtml(publicUrl)}</code>`
                  : `<span class="muted">${escapeHtml(t("advanced.publicBaseUrlEmpty"))}</span>`,
              )}
              ${dlRow(t("advanced.uptime"), escapeHtml(formatUptime(h.uptimeSec)))}
              ${dlRow(
                t("advanced.connections"),
                escapeHtml(
                  t("advanced.connectionsValue", {
                    clients: String(h.connections ?? "—"),
                    turns: String(h.activeTurns ?? "—"),
                  }),
                ),
              )}
              ${(() => {
                const live = h.liveness ?? {};
                const stale = live.stale === true || live.suggestRestart === true;
                const detail = t("advanced.turnLivenessValue", {
                  internal: String(live.consecutiveInternalErrors ?? live.consecutiveTurnErrors ?? 0),
                  errors: String(live.consecutiveTurnErrors ?? 0),
                  ok: String(live.recentTurnOk ?? 0),
                  fail: String(live.recentTurnError ?? 0),
                });
                return dlRow(
                  t("advanced.turnLiveness"),
                  `<span class="status-pill ${stale ? "bad" : "ok"}">${escapeHtml(
                    stale ? t("advanced.turnLivenessStale") : t("advanced.turnLivenessOk"),
                  )}</span> <span class="muted">${escapeHtml(detail)}</span>`,
                );
              })()}
            </dl>
          </section>

          <section class="sys-section">
            <h4>${escapeHtml(t("advanced.osService"))}</h4>
            <p class="muted">${escapeHtml(t("advanced.osServiceHint"))}</p>
            <p class="sys-pill-row">
              <span class="status-pill ${svcInstalled ? "ok" : "warn"}">${escapeHtml(
                svcInstalled ? t("advanced.svcInstalled") : t("advanced.svcNotInstalled"),
              )}</span>
              <span class="status-pill ${svcRunning ? "ok" : "bad"}">${escapeHtml(
                svcRunning ? t("advanced.svcRunning") : t("advanced.svcStopped"),
              )}</span>
              <span class="status-pill">${escapeHtml(managerLabel(svc.manager))}</span>
            </p>
            ${
              svc.lastError
                ? `<p class="le-error">${escapeHtml(t("advanced.svcLastError", { err: String(svc.lastError) }))}</p>`
                : ""
            }
            <div class="row sys-health-actions">
              <button type="button" id="svc-install">${escapeHtml(t("advanced.svcInstall"))}</button>
              <button type="button" class="secondary" id="svc-restart" ${svcInstalled ? "" : "disabled"}>${escapeHtml(t("advanced.svcRestart"))}</button>
              <button type="button" class="secondary" id="svc-uninstall" ${svcInstalled ? "" : "disabled"}>${escapeHtml(t("advanced.svcUninstall"))}</button>
            </div>
            <p id="svc-action-status" class="muted"></p>
          </section>

          <section class="sys-section">
            <h4>${escapeHtml(t("advanced.mobilePush"))}</h4>
            <p class="muted">${escapeHtml(t("advanced.mobilePushHint"))}</p>
            <button type="button" class="secondary" id="push-test">${escapeHtml(t("advanced.sendTestPush"))}</button>
            <p id="push-action-status" class="muted"></p>
          </section>

          <section class="sys-section">
            <h4>${escapeHtml(t("approvals.grants"))}</h4>
            <p class="muted">${escapeHtml(t("approvals.grantsHint"))}</p>
            ${grantRows}
          </section>

          <section class="sys-section">
            <h4>${escapeHtml(t("advanced.eventsTitle"))}</h4>
            <p class="muted">${escapeHtml(t("advanced.eventsHint"))}</p>
            ${eventRows}
          </section>`);
        wireTabs();
        document.getElementById("open-setup-guide")?.addEventListener("click", () => {
          void openSetupGuide({ firstLaunch: false });
        });
        const appVerEl = document.getElementById("app-update-current");
        const appUpdateStatus = document.getElementById("app-update-status");
        if (isTauriShell()) {
          void tauriInvoke("app_product_version").then((ver) => {
            if (appVerEl && ver) appVerEl.textContent = String(ver);
          });
        } else if (appVerEl) {
          appVerEl.textContent = t("appUpdate.unknownVersion");
        }
        document.getElementById("app-update-check")?.addEventListener("click", () => {
          if (appUpdateInstalling) return;
          if (appUpdateStatus) appUpdateStatus.textContent = "";
          void runAppUpdateCheck({ mode: "manual" });
        });
        document.getElementById("app-update-open-releases")?.addEventListener("click", () => {
          void openExternalUrl(APP_RELEASES_URL);
        });
        el.querySelectorAll("[data-revoke-grant]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const grantId = btn.getAttribute("data-revoke-grant");
            if (!grantId) return;
            const ans = await rpc("home.revokeGrant", { id: grantId });
            if (ans.error) showToast(errMsg(ans), "err");
            else showToast(t("approvals.grantRevoked"), "ok");
            await showView("system");
          });
        });
        document.getElementById("save-ws")?.addEventListener("click", () => {
          const next = document.getElementById("ws")?.value?.trim() || "";
          localStorage.setItem("envoyhome.wsUrl", next);
          showToast(t("advanced.wsSaved"), "ok");
          if (sock) sock.close();
          connect();
        });
        const runSvcAction = async (btnId, statusId, run) => {
          const btn = document.getElementById(btnId);
          const statusEl = document.getElementById(statusId);
          if (btn) btn.disabled = true;
          if (statusEl) statusEl.textContent = t("advanced.working");
          const ans = await run();
          if (btn) btn.disabled = false;
          if (ans.error) {
            if (statusEl) statusEl.textContent = "";
            showToast(errMsg(ans) || t("advanced.actionFailed"), "err");
            return;
          }
          showToast(t("advanced.actionOk"), "ok");
          await showView("system");
        };
        document.getElementById("svc-install")?.addEventListener("click", () =>
          runSvcAction("svc-install", "svc-action-status", () =>
            rpc("home.installService", { manager: "auto" }),
          ),
        );
        document.getElementById("svc-restart")?.addEventListener("click", () =>
          runSvcAction("svc-restart", "svc-action-status", () => rpc("home.restartService", {})),
        );
        document.getElementById("svc-uninstall")?.addEventListener("click", async () => {
          // Tauri/WKWebView blocks window.confirm (returns false silently).
          if (
            !(await confirmDialog({
              title: t("advanced.svcUninstall"),
              body: t("advanced.confirmUninstall"),
              okLabel: t("advanced.svcUninstall"),
              danger: true,
            }))
          ) {
            return;
          }
          await runSvcAction("svc-uninstall", "svc-action-status", () =>
            rpc("home.uninstallService", { confirm: true }),
          );
        });
        document.getElementById("push-test")?.addEventListener("click", async () => {
          const statusEl = document.getElementById("push-action-status");
          const btn = document.getElementById("push-test");
          if (btn) btn.disabled = true;
          if (statusEl) statusEl.textContent = t("advanced.working");
          const ans = await rpc("home.sendTestPush", {
            title: t("app.name"),
            body: t("advanced.testPushBody"),
          });
          if (btn) btn.disabled = false;
          if (statusEl) statusEl.textContent = "";
          if (ans.error) showToast(errMsg(ans) || t("advanced.pushFailed"), "err");
          else showToast(t("advanced.pushSent"), "ok");
        });
        return;
      }
    }

    el.innerHTML = `<h2>${id}</h2><p>${escapeHtml(t("app.unknownView"))}</p>`;
  } catch (err) {
    el.innerHTML = `<h2>${id}</h2><pre>${err instanceof Error ? err.message : String(err)}</pre>`;
  }
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * In-app confirm — Tauri/WKWebView often blocks window.confirm (returns false silently).
 * @param {{
 *   title: string,
 *   body: string,
 *   okLabel?: string,
 *   cancelLabel?: string,
 *   danger?: boolean,
 * }} opts
 * @returns {Promise<boolean>}
 */
function confirmDialog(opts) {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop wf-prompt-backdrop";
    backdrop.setAttribute("role", "presentation");
    let closed = false;
    const bodyHtml = escapeHtml(opts.body || "")
      .split(/\n{2,}/)
      .map((p) => `<p class="confirm-dialog-body">${p.replace(/\n/g, "<br>")}</p>`)
      .join("");
    backdrop.innerHTML = `
      <div class="modal-card wf-prompt-card confirm-dialog-card" role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title">
        <h2 id="confirm-dialog-title">${escapeHtml(opts.title)}</h2>
        <div class="confirm-dialog-copy">${bodyHtml}</div>
        <div class="row wf-prompt-actions">
          <button type="button" class="secondary" data-confirm-cancel>${escapeHtml(opts.cancelLabel || t("workflows.cancel"))}</button>
          <button type="button" class="${opts.danger ? "danger" : ""}" data-confirm-ok>${escapeHtml(opts.okLabel || t("app.save"))}</button>
        </div>
      </div>`;
    const finish = (value) => {
      if (closed) return;
      closed = true;
      document.removeEventListener("keydown", onKeydown, true);
      backdrop.remove();
      resolve(value);
    };
    const onKeydown = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        finish(false);
      } else if (ev.key === "Enter") {
        ev.preventDefault();
        ev.stopPropagation();
        // Danger confirms require an explicit click (focused OK would still
        // activate via the browser default Enter→button path).
        if (!opts.danger) finish(true);
      }
    };
    backdrop.querySelector("[data-confirm-cancel]")?.addEventListener("click", () => finish(false));
    backdrop.querySelector("[data-confirm-ok]")?.addEventListener("click", () => finish(true));
    backdrop.addEventListener("click", (ev) => {
      if (ev.target === backdrop) finish(false);
    });
    document.addEventListener("keydown", onKeydown, true);
    document.body.appendChild(backdrop);
    // Prefer Cancel focus on destructive confirms so Enter never means delete.
    /** @type {HTMLButtonElement | null} */
    const focusBtn = opts.danger
      ? backdrop.querySelector("[data-confirm-cancel]")
      : backdrop.querySelector("[data-confirm-ok]");
    focusBtn?.focus();
  });
}

/**
 * Trigger a local download from mesh-fetched artifact bytes (no public URL).
 * @param {string} fileName
 * @param {string} mime
 * @param {"utf8"|"base64"} encoding
 * @param {string} payload
 */
function downloadArtifactLocal(fileName, mime, encoding, payload) {
  /** @type {BlobPart} */
  let part;
  if (encoding === "base64") {
    const bin = atob(payload);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    part = arr;
  } else {
    part = payload;
  }
  const blob = new Blob([part], { type: mime || "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName || "download";
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2_000);
}

/** True when a signed artifact URL is useful off-loopback (Design §9.5d). */
function isReachablePublicArtifactUrl(url) {
  try {
    const u = new URL(String(url || ""));
    const h = u.hostname.toLowerCase();
    return h !== "127.0.0.1" && h !== "localhost" && h !== "::1" && h !== "[::1]";
  } catch {
    return false;
  }
}

function artifactFileTitle(path) {
  const p = String(path || "");
  const slash = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return slash >= 0 ? p.slice(slash + 1) : p || t("artifacts.unnamed");
}

function closeChatDocPane() {
  chatDocPane = null;
  const pane = document.getElementById("chat-doc-pane");
  const layout = document.querySelector(".chat-layout");
  if (pane) {
    pane.hidden = true;
    const body = pane.querySelector("[data-doc-body]");
    if (body) body.innerHTML = "";
  }
  layout?.classList.remove("has-doc-pane");
  document.removeEventListener("keydown", onChatDocPaneKey, true);
}

function onChatDocPaneKey(ev) {
  if (ev.key !== "Escape" || !chatDocPane) return;
  // Don't steal Escape from modals / choice overlays.
  if (document.querySelector(".modal-backdrop")) return;
  ev.preventDefault();
  ev.stopPropagation();
  closeChatDocPane();
}

function bindChatDocPaneChrome() {
  const pane = document.getElementById("chat-doc-pane");
  if (!pane || pane.dataset.chromeBound === "1") return;
  pane.dataset.chromeBound = "1";
  pane.querySelector("[data-doc-close]")?.addEventListener("click", () => {
    closeChatDocPane();
  });
}

/**
 * Fill Chat right-side document pane (Design §9.5d — stay in conversation).
 * @param {{ accountId: string, path: string }} opts
 */
async function fillChatDocPane(opts) {
  const pathNorm = String(opts.path || "").replace(/\\/g, "/");
  const title = artifactFileTitle(pathNorm);
  chatDocPane = { accountId: opts.accountId, path: pathNorm };
  const pane = document.getElementById("chat-doc-pane");
  const layout = document.querySelector(".chat-layout");
  if (!pane || !layout) {
    await openArtifactViewerModal(opts);
    return;
  }
  bindChatDocPaneChrome();
  layout.classList.add("has-doc-pane");
  pane.hidden = false;
  document.addEventListener("keydown", onChatDocPaneKey, true);

  const titleEl = pane.querySelector("[data-doc-title]");
  const pathEl = pane.querySelector("[data-doc-path]");
  const bodyEl = pane.querySelector("[data-doc-body]");
  const dlBtn = /** @type {HTMLButtonElement | null} */ (pane.querySelector("[data-doc-download]"));
  const copyBtn = /** @type {HTMLButtonElement | null} */ (pane.querySelector("[data-doc-copy]"));
  const promoteBtn = /** @type {HTMLButtonElement | null} */ (pane.querySelector("[data-doc-promote]"));
  const nudge = pane.querySelector("[data-doc-lo-nudge]");
  if (titleEl) titleEl.textContent = title;
  if (pathEl) pathEl.textContent = pathNorm;
  if (bodyEl) bodyEl.innerHTML = `<p class="muted">${escapeHtml(t("artifacts.loading"))}</p>`;
  if (dlBtn) {
    dlBtn.hidden = true;
    dlBtn.onclick = null;
  }
  if (copyBtn) {
    copyBtn.hidden = true;
    copyBtn.onclick = null;
  }
  if (promoteBtn) {
    promoteBtn.hidden = true;
    promoteBtn.onclick = null;
  }
  if (nudge) {
    nudge.hidden = true;
    nudge.textContent = "";
  }

  if (/^output\/exports\//i.test(pathNorm) && !/\.(md|markdown|txt|html|csv)$/i.test(pathNorm)) {
    void rpc("home.getDocumentExportStatus", {})
      .then((ans) => {
        const st = ans?.result;
        if (!st || st.libreOfficeRuntime === "ready" || !nudge) return;
        if (chatDocPane?.path !== pathNorm) return;
        nudge.hidden = false;
        nudge.textContent = t("artifacts.loOpenNudge");
      })
      .catch(() => undefined);
  }

  if (canPromoteKnowledgePathClient(pathNorm) && promoteBtn) {
    promoteBtn.hidden = false;
    promoteBtn.onclick = async () => {
      const ans = await rpc("home.promoteKnowledgeFile", {
        accountId: opts.accountId,
        sourcePath: pathNorm,
      });
      if (ans.error) {
        showToast(errMsg(ans) || t("chat.promoteFailed"), "err");
      } else {
        showToast(
          t("chat.promotedKnowledge", {
            path: String(ans.result?.knowledgePath || "knowledge/"),
          }),
          "ok",
        );
      }
    };
  }

  await loadArtifactContentInto({
    accountId: opts.accountId,
    path: pathNorm,
    title,
    bodyEl,
    dlBtn,
    copyBtn,
    canMintLink: !pathNorm.startsWith("workspace/"),
    paneToken: true,
  });
}

/**
 * Shared content fill for modal or Chat doc pane.
 * @param {{
 *   accountId: string,
 *   path: string,
 *   title: string,
 *   bodyEl: Element | null,
 *   dlBtn: HTMLButtonElement | null,
 *   copyBtn: HTMLButtonElement | null,
 *   canMintLink: boolean,
 * }} ctx
 */
async function loadArtifactContentInto(ctx) {
  const { accountId, path, title, bodyEl, dlBtn, copyBtn, canMintLink } = ctx;
  if (!bodyEl) return;
  const stillCurrent = () =>
    !ctx.paneToken ||
    (chatDocPane?.accountId === accountId && chatDocPane?.path === path);
  try {
    const ans = await rpc("home.getArtifactContent", { accountId, path });
    if (!stillCurrent()) return;
    if (ans.error) {
      const msg = errMsg(ans) || t("artifacts.openFailed");
      const tooLarge = /8 MiB|exceeds .*bytes/i.test(msg);
      bodyEl.innerHTML = `<p class="le-error">${escapeHtml(
        tooLarge ? t("artifacts.tooLarge") : msg,
      )}</p>`;
      return;
    }
    const mime = String(ans.result?.mimeType || "application/octet-stream").toLowerCase();
    const encoding = ans.result?.encoding;
    /** @type {(() => void) | null} */
    let onDownload = null;
    if (encoding === "utf8" && typeof ans.result?.text === "string") {
      const text = ans.result.text;
      onDownload = () => downloadArtifactLocal(title, mime, "utf8", text);
      if (
        mime.includes("markdown") ||
        /\.(md|markdown)$/i.test(path) ||
        mime.includes("html")
      ) {
        bodyEl.innerHTML = `<div class="chat-md artifact-viewer-md">${renderChatMarkdown(text)}</div>`;
      } else {
        bodyEl.innerHTML = `<pre class="artifact-viewer-pre">${escapeHtml(text)}</pre>`;
      }
    } else if (encoding === "base64" && typeof ans.result?.base64 === "string") {
      const b64 = ans.result.base64;
      onDownload = () => downloadArtifactLocal(title, mime, "base64", b64);
      if (mime.startsWith("image/")) {
        bodyEl.innerHTML = `<div class="artifact-viewer-img"><img alt="" src="data:${escapeHtml(mime)};base64,${b64}" /></div>`;
      } else if (mime === "application/pdf" || /\.pdf$/i.test(path)) {
        try {
          const raw = atob(b64.replace(/\s+/g, ""));
          const bytes = new Uint8Array(raw.length);
          for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
          const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
          bodyEl.innerHTML = `<iframe class="artifact-viewer-pdf" src="${url}" title="PDF preview" style="width:100%;height:72vh;border:0"></iframe>`;
        } catch {
          bodyEl.innerHTML = `<p class="muted">${escapeHtml(t("artifacts.binaryHint"))}</p>
            <p><button type="button" class="primary" data-artifact-download-inline>${escapeHtml(t("artifacts.download"))}</button></p>`;
          bodyEl
            .querySelector("[data-artifact-download-inline]")
            ?.addEventListener("click", () => onDownload?.());
        }
      } else {
        bodyEl.innerHTML = `<p class="muted">${escapeHtml(t("artifacts.binaryHint"))}</p>
          <p><button type="button" class="primary" data-artifact-download-inline>${escapeHtml(t("artifacts.download"))}</button></p>`;
        bodyEl
          .querySelector("[data-artifact-download-inline]")
          ?.addEventListener("click", () => onDownload?.());
      }
    } else {
      bodyEl.innerHTML = `<p class="muted">${escapeHtml(t("artifacts.binaryHint"))}</p>`;
    }
    if (!stillCurrent()) return;
    if (onDownload && dlBtn) {
      dlBtn.hidden = false;
      dlBtn.onclick = () => onDownload?.();
    }
    if (canMintLink && copyBtn) {
      const minted = await rpc("home.getArtifactUrl", { accountId, path });
      if (!stillCurrent()) return;
      const link = minted.result?.url ? String(minted.result.url) : "";
      if (!minted.error && isReachablePublicArtifactUrl(link)) {
        copyBtn.hidden = false;
        copyBtn.onclick = async () => {
          try {
            if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(link);
            else throw new Error("clipboard unavailable");
            showToast(t("artifacts.copied"));
          } catch {
            showToast(t("artifacts.copyFailed"), "err");
          }
        };
      }
    }
  } catch (err) {
    if (!stillCurrent()) return;
    const raw = String(err?.message || err);
    const tooLarge = /8 MiB|exceeds .*bytes/i.test(raw);
    bodyEl.innerHTML = `<p class="le-error">${escapeHtml(
      tooLarge ? t("artifacts.tooLarge") : raw,
    )}</p>`;
  }
}

/**
 * In-app artifact open over home.getArtifactContent (Design §9.5 mesh-first).
 * Chat: right-side document pane (conversation stays visible).
 * Files / forceModal: modal overlay.
 * @param {{ accountId: string, path: string, forceModal?: boolean }} opts
 */
async function openArtifactViewer(opts) {
  const pathNorm = String(opts.path || "").replace(/\\/g, "/");
  const preferPane =
    !opts.forceModal &&
    isChatSurface(activeView) &&
    !!document.getElementById("chat-doc-pane");
  if (preferPane) {
    await fillChatDocPane({ accountId: opts.accountId, path: pathNorm });
    return;
  }
  await openArtifactViewerModal({ accountId: opts.accountId, path: pathNorm });
}

/** Modal fallback (System → Files, or Chat pane unavailable). */
async function openArtifactViewerModal(opts) {
  const title = artifactFileTitle(opts.path);
  const pathNorm = String(opts.path || "").replace(/\\/g, "/");
  const canMintLink = !pathNorm.startsWith("workspace/");
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop wf-prompt-backdrop";
  backdrop.setAttribute("role", "presentation");
  backdrop.innerHTML = `
    <div class="modal-card modal-card--wide artifact-viewer-card" role="dialog" aria-modal="true" aria-labelledby="artifact-viewer-title">
      <div class="artifact-viewer-head">
        <h2 id="artifact-viewer-title">${escapeHtml(title)}</h2>
        <div class="artifact-viewer-actions">
          <button type="button" class="secondary" data-artifact-copy hidden>${escapeHtml(t("artifacts.copy"))}</button>
          <button type="button" class="secondary" data-artifact-download hidden>${escapeHtml(t("artifacts.download"))}</button>
          <button type="button" class="secondary" data-artifact-promote hidden>${escapeHtml(t("chat.promoteKnowledge"))}</button>
          <button type="button" class="secondary" data-artifact-close>${escapeHtml(t("artifacts.close"))}</button>
        </div>
      </div>
      <p class="muted artifact-viewer-path">${escapeHtml(pathNorm)}</p>
      <div class="artifact-lo-nudge muted" data-artifact-lo-nudge hidden></div>
      <div class="artifact-viewer-body" data-artifact-body>
        <p class="muted">${escapeHtml(t("artifacts.loading"))}</p>
      </div>
    </div>`;
  const close = () => {
    document.removeEventListener("keydown", onKey, true);
    backdrop.remove();
  };
  const onKey = (ev) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    }
  };
  backdrop.querySelector("[data-artifact-close]")?.addEventListener("click", close);
  backdrop.addEventListener("click", (ev) => {
    if (ev.target === backdrop) close();
  });
  document.addEventListener("keydown", onKey, true);
  document.body.appendChild(backdrop);
  if (/^output\/exports\//i.test(pathNorm) && !/\.(md|markdown|txt|html|csv)$/i.test(pathNorm)) {
    void rpc("home.getDocumentExportStatus", {})
      .then((ans) => {
        const st = ans?.result;
        if (!st || st.libreOfficeRuntime === "ready") return;
        const nudge = backdrop.querySelector("[data-artifact-lo-nudge]");
        if (!nudge) return;
        nudge.hidden = false;
        nudge.textContent = t("artifacts.loOpenNudge");
      })
      .catch(() => undefined);
  }
  const bodyEl = backdrop.querySelector("[data-artifact-body]");
  const dlBtn = /** @type {HTMLButtonElement | null} */ (
    backdrop.querySelector("[data-artifact-download]")
  );
  const copyBtn = /** @type {HTMLButtonElement | null} */ (
    backdrop.querySelector("[data-artifact-copy]")
  );
  const promoteBtn = /** @type {HTMLButtonElement | null} */ (
    backdrop.querySelector("[data-artifact-promote]")
  );
  if (canPromoteKnowledgePathClient(pathNorm) && promoteBtn) {
    promoteBtn.hidden = false;
    promoteBtn.addEventListener("click", async () => {
      const ans = await rpc("home.promoteKnowledgeFile", {
        accountId: opts.accountId,
        sourcePath: pathNorm,
      });
      if (ans.error) {
        showToast(errMsg(ans) || t("chat.promoteFailed"), "err");
      } else {
        showToast(
          t("chat.promotedKnowledge", {
            path: String(ans.result?.knowledgePath || "knowledge/"),
          }),
          "ok",
        );
      }
    });
  }
  await loadArtifactContentInto({
    accountId: opts.accountId,
    path: pathNorm,
    title,
    bodyEl,
    dlBtn,
    copyBtn,
    canMintLink,
  });
}

/**
 * In-app form dialog — Tauri/WKWebView often blocks window.prompt.
 * @param {{
 *   title: string,
 *   fields: Array<{ name: string, label: string, value?: string, multiline?: boolean, placeholder?: string }>,
 *   okLabel?: string,
 *   cancelLabel?: string,
 *   refinePrompt?: {
 *     fieldName: string,
 *     buttonLabel?: string,
 *     onRefine: (ctx: { values: Record<string, string> }) => Promise<string>,
 *   },
 * }} opts
 * @returns {Promise<Record<string, string> | null>}
 */
function promptForm(opts) {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop wf-prompt-backdrop";
    backdrop.setAttribute("role", "presentation");
    let busy = false;
    let closed = false;
    const readValues = () => {
      /** @type {Record<string, string>} */
      const out = {};
      for (const f of opts.fields) {
        const el = /** @type {HTMLInputElement | HTMLTextAreaElement | null} */ (
          backdrop.querySelector(`[name="${CSS.escape(f.name)}"]`)
        );
        out[f.name] = (el?.value || "").trim();
      }
      return out;
    };
    const fieldsHtml = opts.fields
      .map((f) => {
        const id = `wf-prompt-${escapeHtml(f.name)}`;
        const control = f.multiline
          ? `<textarea id="${id}" name="${escapeHtml(f.name)}" rows="5" placeholder="${escapeHtml(f.placeholder || "")}">${escapeHtml(f.value || "")}</textarea>`
          : `<input id="${id}" name="${escapeHtml(f.name)}" type="text" value="${escapeHtml(f.value || "")}" placeholder="${escapeHtml(f.placeholder || "")}" />`;
        return `<label class="wf-prompt-field">${escapeHtml(f.label)}${control}</label>`;
      })
      .join("");
    const refineAction = opts.refinePrompt
      ? `<button type="button" class="secondary wf-prompt-refine" data-wf-prompt-refine>
            ${escapeHtml(opts.refinePrompt.buttonLabel || t("workflows.refinePrompt"))}
          </button>`
      : "";
    backdrop.innerHTML = `
      <div class="modal-card wf-prompt-card" role="dialog" aria-modal="true" aria-labelledby="wf-prompt-title">
        <h2 id="wf-prompt-title">${escapeHtml(opts.title)}</h2>
        <form class="wf-prompt-form">${fieldsHtml}
          <p class="muted wf-prompt-status" data-wf-prompt-status hidden></p>
          <div class="row wf-prompt-actions">
            <button type="button" class="secondary" data-wf-prompt-cancel>${escapeHtml(opts.cancelLabel || t("workflows.cancel"))}</button>
            ${refineAction}
            <button type="submit" data-wf-prompt-ok>${escapeHtml(opts.okLabel || t("app.save"))}</button>
          </div>
        </form>
      </div>`;
    const statusEl = /** @type {HTMLElement | null} */ (
      backdrop.querySelector("[data-wf-prompt-status]")
    );
    const setStatus = (text, isError = false) => {
      if (!statusEl) return;
      if (!text) {
        statusEl.hidden = true;
        statusEl.textContent = "";
        statusEl.classList.remove("le-error");
        return;
      }
      statusEl.hidden = false;
      statusEl.textContent = text;
      statusEl.classList.toggle("le-error", isError);
    };
    const setBusy = (next) => {
      busy = next;
      backdrop.querySelectorAll("button, input, textarea").forEach((el) => {
        if (el instanceof HTMLButtonElement && el.matches("[data-wf-prompt-cancel]")) {
          el.disabled = next;
          return;
        }
        if (el instanceof HTMLButtonElement || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          el.disabled = next;
        }
      });
    };
    const finish = (value) => {
      if (closed) return;
      closed = true;
      document.removeEventListener("keydown", onKeydown, true);
      backdrop.remove();
      resolve(value);
    };
    const onKeydown = (ev) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      if (!busy) finish(null);
    };
    const form = backdrop.querySelector("form");
    form?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      if (busy) return;
      finish(readValues());
    });
    backdrop.querySelector("[data-wf-prompt-cancel]")?.addEventListener("click", () => {
      if (!busy) finish(null);
    });
    backdrop.addEventListener("click", (ev) => {
      if (ev.target === backdrop && !busy) finish(null);
    });
    backdrop.querySelector("[data-wf-prompt-refine]")?.addEventListener("click", () => {
      if (busy || !opts.refinePrompt) return;
      void (async () => {
        setBusy(true);
        setStatus(t("workflows.refineWorking"));
        try {
          const refined = await opts.refinePrompt.onRefine({ values: readValues() });
          const ta = /** @type {HTMLTextAreaElement | HTMLInputElement | null} */ (
            backdrop.querySelector(`[name="${CSS.escape(opts.refinePrompt.fieldName)}"]`)
          );
          if (ta && typeof refined === "string") ta.value = refined;
          setStatus(t("workflows.refinePromptDone"));
        } catch (err) {
          setStatus(err instanceof Error ? err.message : String(err), true);
        } finally {
          setBusy(false);
        }
      })();
    });
    document.addEventListener("keydown", onKeydown, true);
    document.body.appendChild(backdrop);
    const first = /** @type {HTMLElement | null} */ (
      backdrop.querySelector("input, textarea")
    );
    queueMicrotask(() => first?.focus());
  });
}

initTheme();
initLocale();
applyDomI18n();
onLocaleChange(() => {
  applyDomI18n();
  renderNav(activeView);
  renderTopbarTools();
  if (sock && sock.readyState === WebSocket.OPEN) void showView(activeView);
});
onThemeChange(() => {
  renderTopbarTools();
});
renderNav(activeView);
startDesktopConnection();
scheduleAutoAppUpdateCheck();
