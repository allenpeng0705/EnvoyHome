// On-disk path roots — Design §4.2. Every daemon path resolves through homePaths
// (Plan B3; mirrors EnvoyCoder's coderPaths).

import { join } from "node:path";

export interface HomePaths {
  readonly stateDir: string;
  readonly daemonJson: string;
  /** Household Owner id — Design §4.1.1 (`ownerAccountId`). */
  readonly householdJson: string;
  readonly accountsDir: string;
  readonly shareDir: string;
  readonly workflowsDir: string;
  readonly skillsDir: string;
  readonly providersDir: string;
  readonly secretsDir: string;
  readonly pairedDevicesDir: string;
  /** APNs/FCM tokens for paired devices — `paired-devices/push-tokens.json`. */
  readonly pushTokensJson: string;
  readonly objectsJson: string;
  readonly bindingsJson: string;
  readonly channelsJson: string;
  /** Household web search config — Design §9.5f (`web-search.json`). */
  readonly webSearchJson: string;
  /** Household browser control config — Design §9.5g (`browser-control.json`). */
  readonly browserControlJson: string;
  /** Local llama.cpp / engine assets (Design §8.5) — never in the app bundle. */
  readonly localEngineDir: string;
  readonly localEngineRuntimeDir: string;
  readonly localEngineModelsDir: string;
  readonly localEngineConfigJson: string;
  /** Last local vs cloud intent for boot restore — `local-engine/launch-preference.json`. */
  readonly localEngineLaunchPreferenceJson: string;
  /** Strata CLI install (Design §8.5.2) — `local-engine/strata/`. */
  readonly localEngineStrataDir: string;
  /** Strata model packs — `local-engine/strata-data/`. */
  readonly localEngineStrataDataDir: string;
  /** Strata config — `local-engine/strata-config.json`. */
  readonly localEngineStrataConfigJson: string;
  /** Strata control archive cache — `local-engine/strata-archives/`. */
  readonly localEngineStrataArchivesDir: string;
  /**
   * Writable XDG data home for Strata engine components (`$XDG_DATA_HOME/strata/…`).
   * Avoids a root-owned `~/.local/share` breaking `strata launch` (Design §8.5.2).
   */
  readonly localEngineStrataXdgHome: string;
  /** Managed LibreOffice runtime (Design §9.5b / P2-K8). */
  readonly libreOfficeDir: string;
  readonly libreOfficeRuntimeDir: string;
  readonly libreOfficeDownloadsDir: string;
  readonly libreOfficeInstallJson: string;
  /** Managed Obscura runtime (Design §9.5f Stage D). */
  readonly obscuraDir: string;
  readonly obscuraRuntimeDir: string;
  readonly obscuraDownloadsDir: string;
  readonly obscuraInstallJson: string;
  /** Managed DuckDB / local SQL runtime (Design §9.5k / P2-S). */
  readonly localSqlDir: string;
  readonly localSqlRuntimeDir: string;
  readonly localSqlDownloadsDir: string;
  readonly localSqlInstallJson: string;
  /** `accounts/<accountId>/` */
  accountRoot(accountId: string): string;
  /** Sandbox root: `accounts/<accountId>/files/` */
  accountFiles(accountId: string): string;
  /** Per-account workflow overlay: `accounts/<accountId>/workflows/` */
  accountWorkflowsDir(accountId: string): string;
  /** Global reusable LLM step templates: `workflows/step-templates.json`. */
  readonly workflowStepTemplatesJson: string;
  /** Per-account LLM step templates: `accounts/<id>/workflow-step-templates.json`. */
  accountWorkflowStepTemplatesJson(accountId: string): string;
  /**
   * Owner office template packs (Design §9.5k) —
   * `accounts/<id>/files/templates/office/<templateId>/`.
   */
  accountOfficeTemplatesDir(accountId: string): string;
  /** Household-shared office templates: `templates/office/`. */
  readonly officeTemplatesDir: string;
}

/**
 * Resolve every on-disk root under `stateDir` (Design §4.2).
 * Callers MUST NOT `join(stateDir, …)` ad hoc for product layout paths.
 */
export function homePaths(stateDir: string): HomePaths {
  const accountsDir = join(stateDir, "accounts");
  return {
    stateDir,
    daemonJson: join(stateDir, "daemon.json"),
    householdJson: join(stateDir, "household.json"),
    accountsDir,
    shareDir: join(stateDir, "share"),
    workflowsDir: join(stateDir, "workflows"),
    skillsDir: join(stateDir, "skills"),
    providersDir: join(stateDir, "providers"),
    secretsDir: join(stateDir, "secrets"),
    pairedDevicesDir: join(stateDir, "paired-devices"),
    pushTokensJson: join(stateDir, "paired-devices", "push-tokens.json"),
    objectsJson: join(stateDir, "objects.json"),
    bindingsJson: join(stateDir, "paired-devices", "bindings.json"),
    channelsJson: join(stateDir, "channels.json"),
    webSearchJson: join(stateDir, "web-search.json"),
    browserControlJson: join(stateDir, "browser-control.json"),
    localEngineDir: join(stateDir, "local-engine"),
    localEngineRuntimeDir: join(stateDir, "local-engine", "runtime"),
    localEngineModelsDir: join(stateDir, "local-engine", "models"),
    localEngineConfigJson: join(stateDir, "local-engine", "config.json"),
    localEngineLaunchPreferenceJson: join(stateDir, "local-engine", "launch-preference.json"),
    localEngineStrataDir: join(stateDir, "local-engine", "strata"),
    localEngineStrataDataDir: join(stateDir, "local-engine", "strata-data"),
    localEngineStrataConfigJson: join(stateDir, "local-engine", "strata-config.json"),
    localEngineStrataArchivesDir: join(stateDir, "local-engine", "strata-archives"),
    localEngineStrataXdgHome: join(stateDir, "local-engine", "strata-xdg"),
    libreOfficeDir: join(stateDir, "libreoffice"),
    libreOfficeRuntimeDir: join(stateDir, "libreoffice", "runtime"),
    libreOfficeDownloadsDir: join(stateDir, "libreoffice", "downloads"),
    libreOfficeInstallJson: join(stateDir, "libreoffice", "install.json"),
    obscuraDir: join(stateDir, "obscura"),
    obscuraRuntimeDir: join(stateDir, "obscura", "runtime"),
    obscuraDownloadsDir: join(stateDir, "obscura", "downloads"),
    obscuraInstallJson: join(stateDir, "obscura", "install.json"),
    localSqlDir: join(stateDir, "localsql"),
    localSqlRuntimeDir: join(stateDir, "localsql", "runtime"),
    localSqlDownloadsDir: join(stateDir, "localsql", "downloads"),
    localSqlInstallJson: join(stateDir, "localsql", "install.json"),
    accountRoot(accountId: string): string {
      return join(accountsDir, accountId);
    },
    accountFiles(accountId: string): string {
      return join(accountsDir, accountId, "files");
    },
    accountWorkflowsDir(accountId: string): string {
      return join(accountsDir, accountId, "workflows");
    },
    workflowStepTemplatesJson: join(stateDir, "workflows", "step-templates.json"),
    accountWorkflowStepTemplatesJson(accountId: string): string {
      return join(accountsDir, accountId, "workflow-step-templates.json");
    },
    accountOfficeTemplatesDir(accountId: string): string {
      return join(accountsDir, accountId, "files", "templates", "office");
    },
    officeTemplatesDir: join(stateDir, "templates", "office"),
  };
}
