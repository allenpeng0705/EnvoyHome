// Doctor loader — mesh, state, channels, migrate plan (Plan B13).

import { collectMeshDoctorIssues } from "../doctor-mesh.js";
import type { DaemonConfig } from "../config.js";
import type { AccountStore } from "../accounts.js";
import type { BindingStore } from "../bindings.js";
import type { ChannelService } from "../channels/service.js";
import type { ObjectRegistry } from "../object-registry.js";
import type { WebSearchService } from "../web-search.js";
import type { BrowserControlService } from "../browser-control.js";
import { isFilesystemRoot } from "../fs-jail.js";
import type { DoctorIssue } from "./issues.js";
import { doctorStateSchemaIssue } from "./migrations.js";
import { doctorHomeClawPlanIssue, planHomeClawMigrate } from "./homeclaw-import.js";

export type { DoctorIssue, DoctorSeverity } from "./issues.js";
export { DOCTOR_MIGRATE_HOMECLAW_PLAN_ID } from "./issues.js";
export { applyDoctorFixes, type DoctorFixDiff, type DoctorFixResult } from "./fixes.js";
export { planHomeClawMigrate, type HomeClawMigratePlan } from "./homeclaw-import.js";

export interface CollectDoctorOptions {
  env?: NodeJS.ProcessEnv;
  production?: boolean;
  dualModeNotes?: string[];
  homeClawRoot?: string;
  importChat?: boolean;
  /** Live mesh status for hosting-failed probe. */
  meshStatus?: import("../mesh-host.js").MeshStatus;
  /** Current household Owner (Design §4.1.1). */
  ownerAccountId?: string | null;
}

export async function collectDoctorIssues(
  deps: {
    config: DaemonConfig;
    accounts: AccountStore;
    bindings: BindingStore;
    channels: ChannelService;
    /** Design §9.5f.1 — warn when browser fallback on but Chromium missing. */
    webSearch?: WebSearchService | null;
    /** Design §9.5g — warn when browser control on but Chromium missing. */
    browserControl?: BrowserControlService | null;
    /** Design §7.4 accuracy — late-fire + TZ signals. */
    schedules?: {
      store: {
        listReceipts: (accountId: string) => Promise<Array<{ latenessMs?: number }>>;
      };
    } | null;
    /** Design §19.10 / V-P2-AMB-3 — heartbeat interval floor. */
    policy?: {
      get: (accountId: string) => Promise<{
        heartbeatEnabled: boolean;
        heartbeatEveryMs: number;
      }>;
    } | null;
    /** Design §19.12 D2 — Owner media-generate gate. */
    mediaGenerate?: {
      get: (accountId: string) => Promise<{ enabled: boolean }>;
    } | null;
    /** True when an OpenAI-compat provider with secret exists. */
    hasImageGenerateProvider?: () => boolean;
    /** Knowledge-RAG — Home embed + Doc KB index health. */
    embedEngine?: {
      getStatus: () => Promise<{
        enabled: boolean;
        ready: boolean;
        mode: string;
        hint?: string;
      }>;
    } | null;
    /** Design §8.5.2 — Strata pack ready but stopped. */
    strata?: {
      getStatus: () => Promise<{
        packReady: boolean;
        running: boolean;
        enabled: boolean;
        providerSelected: boolean;
      }>;
    } | null;
    knowledge?: {
      knowledge: {
        status: (accountId: string) => Promise<{
          embedStale: boolean;
          sectionCount: number;
          lastReindexAt: string | null;
        }>;
      };
      episodic: {
        status: (accountId: string) => Promise<{
          activeCount: number;
          embedStale: boolean;
          lastSummarizeAt: string | null;
        }>;
      };
      getPolicy?: (accountId: string) => Promise<{ knowledgeInject: string }>;
    } | null;
    /** When true, KnowYou summarize was skipped for Privacy Mode this boot (optional). */
    knowYouSummarizeSkippedPrivacy?: string[];
    /** Agent P2-E3 — enabled provider native tool wire summary. */
    agentToolWireDoctorMessage?: () => string;
  },
  options: CollectDoctorOptions = {},
): Promise<DoctorIssue[]> {
  const issues: DoctorIssue[] = [];

  if (deps.agentToolWireDoctorMessage) {
    issues.push({
      id: "agent.tool_wire",
      severity: "info",
      message: deps.agentToolWireDoctorMessage(),
      fixable: false,
    });
  }

  issues.push(
    ...collectMeshDoctorIssues({
      dualModeNotes: options.dualModeNotes ?? [],
      meshHostingEnabled: deps.config.meshHostingEnabled,
      ...(options.meshStatus !== undefined ? { meshStatus: options.meshStatus } : {}),
      ...(options.env !== undefined ? { env: options.env } : {}),
      ...(options.production !== undefined ? { production: options.production } : {}),
    }),
  );

  const schema = doctorStateSchemaIssue(deps.config);
  if (schema) issues.push(schema);

  const accountRows = await deps.accounts.list();
  const accountIds = new Set(accountRows.map((a) => a.accountId));
  const ownerAccountId =
    options.ownerAccountId !== undefined ? options.ownerAccountId : null;

  if (accountRows.length > 0 && !ownerAccountId) {
    issues.push({
      id: "household.owner_missing",
      severity: "error",
      message: "accounts exist but household Owner is unset",
      fixable: true,
    });
  } else if (
    ownerAccountId &&
    accountRows.length > 0 &&
    !accountIds.has(ownerAccountId)
  ) {
    issues.push({
      id: "household.owner_missing",
      severity: "error",
      message: `household Owner ${ownerAccountId} is not a known account`,
      fixable: true,
    });
  }

  if (ownerAccountId) {
    const violations = await deps.bindings.listOwnerExclusiveViolations(ownerAccountId);
    if (violations.length > 0) {
      issues.push({
        id: "household.owner_bind_exclusive",
        severity: "error",
        message: `${violations.length} device(s) bind Owner with other seats (Design §4.1.1 R2)`,
        fixable: true,
      });
    }
    const staleRootIds: string[] = [];
    for (const a of accountRows) {
      if (a.accountId === ownerAccountId) continue;
      const mounts = await deps.accounts.getWorkspaceMounts(a.accountId);
      if (mounts.some((m) => isFilesystemRoot(m.hostPath))) {
        staleRootIds.push(a.accountId);
      }
    }
    if (staleRootIds.length > 0) {
      issues.push({
        id: "household.workspace_root_non_owner",
        severity: "error",
        message: `filesystem-root workspace on non-Owner seat(s): ${staleRootIds.join(", ")}`,
        fixable: true,
      });
    }
  }

  for (const binding of await deps.bindings.list({})) {
    if (binding.accountId && !accountIds.has(binding.accountId)) {
      issues.push({
        id: "accounts.binding_orphan",
        severity: "warn",
        message: `binding ${binding.bindingId} references missing account ${binding.accountId}`,
        fixable: false,
      });
    }
  }

  const objects: ObjectRegistry = deps.channels.objects;
  const stale = await objects.list({ bound: false });
  if (stale.length > 50) {
    issues.push({
      id: "smarthome.unbound_cap",
      severity: "warn",
      message: `${stale.length} unbound objects exceed the 50-entry cap`,
      fixable: false,
    });
  }

  const plan = await planHomeClawMigrate({
    targetStateDir: deps.config.stateDir,
    ...(options.homeClawRoot !== undefined ? { homeClawRoot: options.homeClawRoot } : {}),
    ...(options.importChat !== undefined ? { importChat: options.importChat } : {}),
  });
  if (plan) {
    issues.push(doctorHomeClawPlanIssue(plan));
  }

  if (deps.webSearch) {
    const ws = await deps.webSearch.getPublicConfig();
    const needsBrowserSerp = ws.fallback === "browser" || ws.provider === "browser";
    if (needsBrowserSerp) {
      // Stage E: auto is fine with Obscura OR Chromium; forced engine needs that one.
      const choice = ws.serpBrowserEngine ?? "auto";
      const obscuraOk = ws.obscuraRuntime === "ready";
      const chromeOk = ws.browserRuntime === "ready";
      const serpOk =
        choice === "auto"
          ? obscuraOk || chromeOk
          : choice === "obscura"
            ? obscuraOk
            : chromeOk;
      if (!serpOk) {
        const hint =
          choice === "obscura"
            ? ws.obscuraInstallHint
            : choice === "chromium"
              ? ws.browserInstallHint
              : `Obscura: ${ws.obscuraInstallHint}; Chromium: ${ws.browserInstallHint}`;
        issues.push({
          id: "websearch.browser_runtime_missing",
          severity: "warn",
          message:
            ws.provider === "browser"
              ? `web_search provider is browser but no SERP engine is ready — ${hint}`
              : `web_search browser fallback is on but no SERP engine is ready — ${hint}`,
          fixable: false,
        });
      }
    }
  }

  if (deps.browserControl) {
    const bc = await deps.browserControl.getPublicConfig();
    // Warn when managed headless is needed and neither (or forced) engine is ready.
    const needsManaged =
      bc.enabled &&
      (bc.defaultProfile === "managed" ||
        (!bc.personalReady && !bc.remoteReady));
    if (needsManaged) {
      const choice = bc.managedEngine ?? "auto";
      const obscuraOk = bc.obscuraRuntime === "ready";
      const chromeOk = bc.browserRuntime === "ready";
      const managedOk =
        choice === "auto"
          ? obscuraOk || chromeOk
          : choice === "obscura"
            ? obscuraOk
            : chromeOk;
      if (!managedOk) {
        const hint =
          choice === "obscura"
            ? bc.obscuraInstallHint
            : choice === "chromium"
              ? bc.browserInstallHint
              : `Obscura: ${bc.obscuraInstallHint}; Chromium: ${bc.browserInstallHint}`;
        issues.push({
          id: "browser.runtime_missing",
          severity: "warn",
          message: `browser control needs a managed headless engine on the daemon host — ${hint}`,
          fixable: false,
        });
      }
    }
  }

  const missingTz = accountRows.filter((a) => !a.timeZone).map((a) => a.accountId);
  if (missingTz.length > 0) {
    issues.push({
      id: "accounts.timezone_unset",
      severity: "warn",
      message: `${missingTz.length} profile(s) lack IANA timeZone — schedule wall times use host default until set (System → Profiles)`,
      fixable: false,
    });
  }

  if (deps.schedules) {
    const LATE_MS = 5 * 60_000;
    let lateCount = 0;
    for (const a of accountRows) {
      const receipts = await deps.schedules.store.listReceipts(a.accountId);
      const recent = receipts.slice(-20);
      lateCount += recent.filter((r) => (r.latenessMs ?? 0) >= LATE_MS).length;
    }
    if (lateCount > 0) {
      issues.push({
        id: "schedule.late_fire",
        severity: "warn",
        message: `${lateCount} recent schedule fire(s) ran ≥5 minutes late — check daemon uptime / host clock`,
        fixable: false,
      });
    }
  }

  // Design §19.10 / V-P2-AMB-3 — warn when enabled heartbeat is below household floor.
  if (deps.policy) {
    const { MIN_HEARTBEAT_INTERVAL_MS } = await import("../schedule/heartbeat.js");
    const under: string[] = [];
    for (const a of accountRows) {
      const pol = await deps.policy.get(a.accountId);
      if (pol.heartbeatEnabled && pol.heartbeatEveryMs < MIN_HEARTBEAT_INTERVAL_MS) {
        under.push(a.accountId);
      }
    }
    if (under.length > 0) {
      issues.push({
        id: "schedule.heartbeat_interval_low",
        severity: "warn",
        message: `heartbeat interval below household minimum (${MIN_HEARTBEAT_INTERVAL_MS}ms) for: ${under.join(", ")}`,
        fixable: false,
      });
    }
  }

  // Design §19.12 D2 / V-P2-MEDIA-2 — enabled generate without a provider is a dead switch.
  if (deps.mediaGenerate && deps.hasImageGenerateProvider) {
    const enabledWithoutProvider: string[] = [];
    if (!deps.hasImageGenerateProvider()) {
      for (const a of accountRows) {
        const mg = await deps.mediaGenerate.get(a.accountId);
        if (mg.enabled) enabledWithoutProvider.push(a.accountId);
      }
    }
    if (enabledWithoutProvider.length > 0) {
      issues.push({
        id: "media.generate_no_provider",
        severity: "warn",
        message: `image_generate enabled but no OpenAI-compat provider with secret for: ${enabledWithoutProvider.join(", ")}`,
        fixable: false,
      });
    }
  }

  // Knowledge-RAG §5 / V-EMB-6 — embed sidecar + stale indexes.
  if (deps.embedEngine) {
    const emb = await deps.embedEngine.getStatus();
    if (emb.enabled && !emb.ready) {
      issues.push({
        id: "embed.sidecar_down",
        severity: "warn",
        message:
          emb.hint ??
          `Home embed engine enabled (${emb.mode}) but not ready — check download / Ollama / :18793`,
        fixable: false,
      });
    }
  }

  // Design §8.5.2 / V-STRATA — pack ready but not serving (Owner may Start / Use).
  if (deps.strata) {
    const st = await deps.strata.getStatus();
    if (st.packReady && st.enabled && !st.running) {
      issues.push({
        id: "strata.pack_ready_stopped",
        severity: "info",
        message:
          "Strata pack is on disk but not serving — Start or Use Strata now under Settings → LLM → Local Model",
        fixable: false,
      });
    }
  }
  if (deps.knowledge) {
    const KNOWYOU_SOFT_CAP = 5000; // align with DEFAULT_KNOWYOU_ACTIVE_CAP
    const KB_SECTION_SOFT_CAP = 2000; // align with DEFAULT_KNOWLEDGE_SECTION_CAP
    for (const a of accountRows) {
      const st = await deps.knowledge.knowledge.status(a.accountId);
      if (st.embedStale) {
        issues.push({
          id: "knowledge.embed_model_mismatch",
          severity: "warn",
          message: `Doc KB vectors stale for ${a.accountId} — run home.reindexKnowledge after embed model change`,
          fixable: false,
        });
      }
      if (st.sectionCount === 0 && !st.lastReindexAt) {
        issues.push({
          id: "knowledge.index_stale",
          severity: "info",
          message: `Doc KB index empty for ${a.accountId} — add knowledge/*.md and reindex if you use Doc KB`,
          fixable: false,
        });
      }
      if (st.sectionCount >= KB_SECTION_SOFT_CAP) {
        issues.push({
          id: "knowledge.index_stale",
          severity: "warn",
          message: `Doc KB has ${st.sectionCount} sections for ${a.accountId} (soft cap ${KB_SECTION_SOFT_CAP}) — archive or split knowledge/`,
          fixable: false,
        });
      }
      try {
        const ky = await deps.knowledge.episodic.status(a.accountId);
        if (ky.activeCount > KNOWYOU_SOFT_CAP) {
          issues.push({
            id: "knowyou.over_cap",
            severity: "warn",
            message: `KnowYou has ${ky.activeCount} active rows for ${a.accountId} (soft cap ${KNOWYOU_SOFT_CAP}) — compact / summarize`,
            fixable: false,
          });
        }
        if (ky.embedStale) {
          issues.push({
            id: "knowledge.embed_model_mismatch",
            severity: "warn",
            message: `KnowYou vectors stale for ${a.accountId} — re-enable embed or reindex`,
            fixable: false,
          });
        }
      } catch {
        /* no episodic yet */
      }
    }
  }
  for (const accountId of deps.knowYouSummarizeSkippedPrivacy ?? []) {
    issues.push({
      id: "knowyou.summarize_skipped_privacy",
      severity: "info",
      message: `KnowYou summarize skipped (Privacy Mode) for ${accountId}`,
      fixable: false,
    });
  }

  // Design §9.5b / V-OFFICE-10…14 — LibreOffice for print-quality export.
  {
    const { getDocumentExportStatus } = await import("../document-export-lo.js");
    const lo = await getDocumentExportStatus(options.env ?? process.env);
    if (lo.libreOfficeRuntime === "downloading") {
      issues.push({
        id: "office.libreoffice_downloading",
        severity: "info",
        message:
          "LibreOffice is downloading for print-quality exports — exports still work with a simpler layout until ready",
        fixable: false,
      });
    } else if (lo.libreOfficeRuntime === "failed") {
      issues.push({
        id: "office.libreoffice_missing",
        severity: "warn",
        message: `LibreOffice install failed — ${lo.lastError ?? "unknown"}. ${lo.whyText} Open System → Files to retry, or: ${lo.libreOfficeInstallHint}`,
        fixable: false,
      });
    } else if (lo.libreOfficeRuntime === "missing") {
      const declined = lo.autoInstall?.declined
        ? " (auto-install declined — use System → Files to install)"
        : "";
      issues.push({
        id: "office.libreoffice_missing",
        severity: lo.autoInstall?.declined ? "info" : "warn",
        message: `LibreOffice not found — exports use structure-only JS writers.${declined} ${lo.whyText} Install: ${lo.libreOfficeInstallHint}`,
        fixable: false,
      });
    }
  }

  // Design §9.5k / P2-S4 — optional DuckDB (info only; never required).
  {
    const { getLocalSqlInstallService } = await import("../localsql-install.js");
    const svc = getLocalSqlInstallService();
    if (svc) {
      const st = svc.getStatus();
      if (st.localSqlRuntime === "downloading") {
        issues.push({
          id: "office.localsql_downloading",
          severity: "info",
          message:
            "DuckDB is downloading — sql_load/sql_query stay absent until ready; core table_transform still works",
          fixable: false,
        });
      } else if (st.localSqlRuntime === "failed") {
        issues.push({
          id: "office.localsql_failed",
          severity: "info",
          message: `DuckDB install failed — sql_load/sql_query absent. ${st.lastError ?? "unknown"}. Retry under System → Files, or set ENVOYHOME_DUCKDB.`,
          fixable: false,
        });
      } else if (st.localSqlRuntime === "missing") {
        issues.push({
          id: "office.localsql_optional",
          severity: "info",
          message: `Optional DuckDB not installed — sql_load/sql_query absent from the agent catalogue until Owner installs (never automatic). Prefer table_transform, then Owner MCP for remote BI. ${st.localSqlInstallHint}`,
          fixable: false,
        });
      }
      // ready → silent (tools already in catalogue; Settings shows status)
    }
  }

  return issues;
}
