/**
 * EnvoyHome Local Strata service (Design §8.5.2 / P2-T).
 * Peer: ../EnvoyMesh/apps/node/src/envoy-local-strata-{install,engine,runtime,lifecycle}.ts
 */
import { createHash, randomBytes } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { HomePaths } from "../home-paths.js";
import { writeLaunchPreference } from "./launch-preference.js";
import type { ProviderStore } from "../providers-store.js";
import { detectHomeLocalHardware } from "./hw.js";
import { strataRoutingProfile } from "./routing-profile.js";
import { detectLocalPlatform } from "./platform.js";
import {
  HOME_STRATA_BASE,
  HOME_STRATA_PORT,
  HOME_STRATA_PROVIDER_ID,
} from "./ports.js";
import {
  getHomeStrataCatalogFamily,
  listHomeStrataCatalogWithFit,
  resolveHomeStrataLaunchSpec,
  type HomeStrataLaunchSpec,
  type HomeStrataCatalogEntry,
} from "./strata-catalog.js";
import {
  abortActiveStrataCliStreaming,
  isStrataAccessError,
  killStrataListenerOnPort,
  resolveStrataCliPath,
  resolveStrataCliPathAsync,
  runStrataCli,
  runStrataCliStreaming,
} from "./strata-cli.js";
import { assertTarEntriesSafe, assertZipEntriesSafe } from "./integrity.js";
import { buildStrataLaunchArgs, parseStrataPlanBytes } from "./strata-launch.js";
import {
  discoverStrataPacksOnDisk,
  removeStrataCatalogPackFromDisk,
  resolveInstalledStrataLaunchQuant,
  scanStrataDataDirForReadyQuant,
  type StrataInstalledModelRow,
  type StrataPackDiskState,
} from "./strata-pack-discovery.js";
import {
  HOME_STRATA_MIN_ARCHIVE_BYTES,
  HOME_STRATA_MIN_FREE_BYTES,
  assertHomeStrataSha256,
  homeStrataControlCdnArchiveName,
  isHomeStrataCdnUrl,
  isHomeStrataPackSourceFailoverable,
  resolveHomeStrataControlAsset,
  resolveHomeStrataControlDownloadUrls,
  resolveHomeStrataDownloadRegion,
  resolveHomeStrataPackSourceAttempts,
  type HomeStrataEffectiveRegion,
} from "./strata-manifest.js";
import { sha256File } from "./integrity.js";

const execFileAsync = promisify(execFile);

/** Mesh READY_DEADLINE_MS — GPU reload can take minutes after CLI exit. */
const READY_DEADLINE_MS = 600_000;
const DOWNLOAD_PROGRESS_POLL_MS = 2_000;

export type HomeStrataPhase =
  | "disabled"
  | "idle"
  | "installing-cli"
  | "installed"
  | "downloading-model"
  | "starting"
  | "serving"
  | "sleeping"
  | "stopping"
  | "error";

export type HomeStrataDownloadRegion = "auto" | "cn" | "global";

export interface HomeStrataConfig {
  enabled: boolean;
  cliVersion?: string;
  activeFamilyId?: string;
  activeModelId?: string;
  /** Strata `--model` quant used for the installed pack (IQ3_S, SQ-10, …). */
  activeLaunchQuant?: string;
  packReady: boolean;
  /** Catalog ids with a downloaded pack in strata-data (multi-pack). */
  installedFamilyIds?: string[];
  downloadRegion: HomeStrataDownloadRegion;
  /** Daemon-generated API key (also stored in secrets for the provider). */
  apiKey?: string;
  /** True when this daemon process started the Strata server. */
  weStarted?: boolean;
}

export interface HomeStrataStatus {
  phase: HomeStrataPhase;
  enabled: boolean;
  cliInstalled: boolean;
  cliVersion?: string;
  packReady: boolean;
  running: boolean;
  sleeping: boolean;
  borrowed: boolean;
  providerSelected: boolean;
  baseUrl: string;
  port: number;
  activeFamilyId?: string;
  activeModelId?: string;
  /** Persisted preference (`auto` | `cn` | `global`). */
  downloadRegion: HomeStrataDownloadRegion;
  /** Resolved mirror after env + locale/TZ (CDN vs GitHub / ModelScope). */
  downloadRegionEffective: HomeStrataEffectiveRegion;
  operationInProgress: boolean;
  /** Byte-progress while downloading a pack (dir-size poll; Mesh pattern). */
  download?: {
    phase: string;
    label?: string;
    fraction?: number;
    /** Catalog family id while a pack download/start is in flight. */
    familyId?: string;
    /** Active pack mirror label (ModelScope / hf-mirror / Hugging Face). */
    source?: string;
  };
  hardwareSummary?: string;
  lastError?: { kind: string; message: string };
  catalog?: HomeStrataCatalogEntry[];
}

export type StrataProgressEmit = (
  event: "home:strata-progress",
  data: Record<string, unknown>,
) => void;

export interface StrataProbeResult {
  running: boolean;
  modelCount: number;
  /**
   * True when the server accepted our pinned API key (HTTP 200 with Bearer).
   * Used to reclaim ownership after daemon restart (Mesh Phase 71 pattern).
   */
  keyAccepted?: boolean;
  /** First served model id from `/v1/models` when available. */
  firstModelId?: string;
}

export interface StrataServiceDeps {
  downloadFile?: (url: string, dest: string, signal?: AbortSignal) => Promise<void>;
  extractArchive?: (
    archivePath: string,
    destDir: string,
    kind: "tar.gz" | "zip",
  ) => Promise<void>;
  probeModels?: (baseUrl: string, apiKey?: string) => Promise<StrataProbeResult>;
  freeBytes?: (dir: string) => Promise<number | undefined>;
  /** Override for tests — defaults to sha256File. */
  sha256File?: (path: string) => Promise<string>;
  /**
   * Called from `useNow` before enabling `envoyhome-strata` — stop Home llama
   * child and clear local-engine / ollama provider rows (V-STRATA-5).
   */
  clearOtherLocals?: () => Promise<void>;
  /** Override Mesh 10-minute readiness deadline (tests). */
  readyDeadlineMs?: number;
  /** Override readiness poll (tests — avoid hitting a real :18794). */
  waitForReady?: (params: {
    baseUrl: string;
    apiKey: string;
    deadlineMs: number;
    signal?: AbortSignal;
  }) => Promise<void>;
}

async function defaultDownloadFile(
  url: string,
  dest: string,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(url, {
    ...(signal ? { signal } : {}),
    redirect: isHomeStrataCdnUrl(url) ? "error" : "follow",
  });
  if (!res.ok || !res.body) {
    throw new Error(`Download failed HTTP ${res.status}`);
  }
  const nodeStream = Readable.fromWeb(res.body as import("stream/web").ReadableStream);
  await pipeline(nodeStream, createWriteStream(dest));
}

async function defaultExtract(
  archivePath: string,
  destDir: string,
  kind: "tar.gz" | "zip",
): Promise<void> {
  await rm(destDir, { recursive: true, force: true });
  await mkdir(destDir, { recursive: true });
  if (kind === "tar.gz") {
    await assertTarEntriesSafe(archivePath);
    await execFileAsync("tar", ["-xzf", archivePath, "-C", destDir], {
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    });
  } else {
    await assertZipEntriesSafe(archivePath);
    if (process.platform === "win32") {
      const ap = archivePath.replace(/'/g, "''");
      const dd = destDir.replace(/'/g, "''");
      await execFileAsync(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          `Expand-Archive -LiteralPath '${ap}' -DestinationPath '${dd}' -Force`,
        ],
        { windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      );
    } else {
      await execFileAsync("unzip", ["-o", archivePath, "-d", destDir], {
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
      });
    }
  }
  // chmod unix binary if present
  const cli = (await resolveStrataCliPathAsync(destDir)) ?? undefined;
  if (cli && process.platform !== "win32") {
    await chmod(cli, 0o755).catch(() => undefined);
  }
}

async function defaultProbe(
  baseUrl: string,
  apiKey?: string,
): Promise<StrataProbeResult> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, {
      ...(apiKey ? { headers: { authorization: `Bearer ${apiKey}` } } : {}),
      signal: AbortSignal.timeout(2_500),
    });
    if (!res.ok) {
      // 401/403 ⇒ something is listening but our key was rejected → borrowed.
      // 503 ⇒ engine loading — treat as running so we don't double-launch.
      if (res.status === 503) return { running: true, modelCount: 0 };
      return { running: res.status === 401 || res.status === 403, modelCount: 0 };
    }
    const body = (await res.json()) as { data?: Array<{ id?: unknown }> };
    const data = Array.isArray(body.data) ? body.data : [];
    const first = data.find((m) => typeof m?.id === "string" && m.id.trim());
    const firstModelId =
      first && typeof first.id === "string" ? first.id.trim() : undefined;
    return {
      running: true,
      modelCount: data.length,
      ...(apiKey ? { keyAccepted: true } : {}),
      ...(firstModelId ? { firstModelId } : {}),
    };
  } catch {
    return { running: false, modelCount: 0 };
  }
}

/**
 * Wait until `/v1/models` accepts our key (Mesh waitForEngineReady).
 * CLI exit alone is not readiness — the engine may still be loading weights.
 */
function waitDelay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("cancelled"));
      return;
    }
    const timer = setTimeout(() => resolve(), ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new Error("cancelled"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function waitForEngineReady(params: {
  baseUrl: string;
  apiKey: string;
  deadlineMs: number;
  signal?: AbortSignal;
}): Promise<void> {
  const endpoint = params.baseUrl.replace(/\/$/, "");
  const deadline = Date.now() + params.deadlineMs;
  let lastBusyRetryAfter = 0;
  for (;;) {
    if (params.signal?.aborted) throw new Error("cancelled");
    try {
      const probeSignal =
        params.signal && typeof AbortSignal.any === "function"
          ? AbortSignal.any([params.signal, AbortSignal.timeout(3_000)])
          : AbortSignal.timeout(3_000);
      const res = await fetch(`${endpoint}/models`, {
        headers: { authorization: `Bearer ${params.apiKey}` },
        signal: probeSignal,
      });
      if (res.ok) return;
      if (res.status === 503) {
        const retryAfter = Number(res.headers.get("retry-after") ?? "0");
        lastBusyRetryAfter = Number.isFinite(retryAfter) ? retryAfter : 0;
        await waitDelay(
          Math.min(Math.max(lastBusyRetryAfter, 1), 30) * 1000,
          params.signal,
        );
      } else {
        await waitDelay(1_000, params.signal);
      }
    } catch (err) {
      if (params.signal?.aborted || (err instanceof Error && err.message === "cancelled")) {
        throw new Error("cancelled");
      }
      await waitDelay(1_000, params.signal);
    }
    if (Date.now() > deadline) {
      if (lastBusyRetryAfter > 0) {
        throw new Error(
          `envoyhome.strata_engine_busy: engine busy past ${params.deadlineMs}ms`,
        );
      }
      throw new Error(
        `envoyhome.strata_timeout: engine did not become ready within ${params.deadlineMs}ms`,
      );
    }
  }
}

async function dirSizeBytes(dir: string): Promise<number> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const entry of entries) {
    try {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) total += await dirSizeBytes(p);
      else if (entry.isFile()) total += (await stat(p)).size;
    } catch {
      // part file rotated — next tick recounts
    }
  }
  return total;
}

async function defaultFreeBytes(dir: string): Promise<number | undefined> {
  try {
    const { statfs } = await import("node:fs/promises");
    const s = await statfs(dir);
    const free = Number(s.bfree) * Number(s.bsize);
    return Number.isFinite(free) ? free : undefined;
  } catch {
    return undefined;
  }
}

function defaultConfig(): HomeStrataConfig {
  return {
    enabled: false,
    packReady: false,
    downloadRegion: "auto",
  };
}

export class StrataService {
  private config: HomeStrataConfig = defaultConfig();
  private phase: HomeStrataPhase = "disabled";
  private lastError: HomeStrataStatus["lastError"];
  private job: AbortController | null = null;
  private jobPromise: Promise<void> | null = null;
  /**
   * Bumped on uninstall (and clear-as-local) so a late install/download/start
   * cannot re-plant the CLI or re-register after wipe.
   */
  private jobEpoch = 0;
  private weStarted = false;
  private downloadProgress: HomeStrataStatus["download"];
  private packDiscoveryCache?: {
    at: number;
    map: Map<string, StrataPackDiskState>;
    installedModels: StrataInstalledModelRow[];
    modelsListOk: boolean;
  };
  private emit: StrataProgressEmit | null = null;
  private readonly deps: {
    downloadFile: NonNullable<StrataServiceDeps["downloadFile"]>;
    extractArchive: NonNullable<StrataServiceDeps["extractArchive"]>;
    probeModels: NonNullable<StrataServiceDeps["probeModels"]>;
    freeBytes: NonNullable<StrataServiceDeps["freeBytes"]>;
    sha256File: NonNullable<StrataServiceDeps["sha256File"]>;
    readyDeadlineMs: number;
    waitForReady: NonNullable<StrataServiceDeps["waitForReady"]>;
    clearOtherLocals?: () => Promise<void>;
  };

  constructor(
    private readonly paths: HomePaths,
    private readonly providers: ProviderStore,
    private readonly logger?: { info: (m: string) => void; warn: (m: string) => void },
    deps: StrataServiceDeps = {},
  ) {
    this.deps = {
      downloadFile: deps.downloadFile ?? defaultDownloadFile,
      extractArchive: deps.extractArchive ?? defaultExtract,
      probeModels: deps.probeModels ?? defaultProbe,
      freeBytes: deps.freeBytes ?? defaultFreeBytes,
      sha256File: deps.sha256File ?? sha256File,
      readyDeadlineMs:
        typeof deps.readyDeadlineMs === "number" && deps.readyDeadlineMs > 0
          ? deps.readyDeadlineMs
          : READY_DEADLINE_MS,
      waitForReady: deps.waitForReady ?? waitForEngineReady,
      ...(deps.clearOtherLocals ? { clearOtherLocals: deps.clearOtherLocals } : {}),
    };
  }

  /** Wire after LocalEngineService exists (daemon boot). */
  setClearOtherLocals(fn: () => Promise<void>): void {
    this.deps.clearOtherLocals = fn;
  }

  setEmit(emit: StrataProgressEmit): void {
    this.emit = emit;
  }

  async load(): Promise<void> {
    try {
      const raw = JSON.parse(
        await readFile(this.paths.localEngineStrataConfigJson, "utf8"),
      ) as Partial<HomeStrataConfig>;
      const installed = Array.isArray(raw.installedFamilyIds)
        ? raw.installedFamilyIds.filter((id): id is string => typeof id === "string")
        : undefined;
      this.config = {
        ...defaultConfig(),
        ...raw,
        packReady: Boolean(raw.packReady),
        enabled: Boolean(raw.enabled),
        downloadRegion:
          raw.downloadRegion === "cn" || raw.downloadRegion === "global"
            ? raw.downloadRegion
            : "auto",
        ...(installed?.length ? { installedFamilyIds: [...new Set(installed)] } : {}),
      };
      if (
        this.config.packReady &&
        this.config.activeFamilyId &&
        !this.config.installedFamilyIds?.includes(this.config.activeFamilyId)
      ) {
        this.config.installedFamilyIds = [
          ...(this.config.installedFamilyIds ?? []),
          this.config.activeFamilyId,
        ];
      }
    } catch {
      this.config = defaultConfig();
    }
    const cli = await this.installedCliPath();
    if (!this.config.enabled) this.phase = "disabled";
    else if (cli) this.phase = this.config.packReady ? "installed" : "installed";
    else this.phase = "idle";
  }

  private async save(): Promise<void> {
    await mkdir(this.paths.localEngineDir, { recursive: true });
    await writeFile(
      this.paths.localEngineStrataConfigJson,
      `${JSON.stringify(this.config, null, 2)}\n`,
      { mode: 0o600 },
    );
  }

  private progress(data: Record<string, unknown>): void {
    this.emit?.("home:strata-progress", {
      phase: this.phase,
      ...data,
      at: new Date().toISOString(),
    });
  }

  /** Shallow + nested (Windows zip often ships `strata-control-…/strata.exe`). */
  private installedCliPath(): Promise<string | undefined> {
    return resolveStrataCliPathAsync(this.paths.localEngineStrataDir);
  }

  private invalidatePackDiscovery(): void {
    delete this.packDiscoveryCache;
  }

  private async refreshPackDiscovery(): Promise<{
    map: Map<string, StrataPackDiskState>;
    installedModels: StrataInstalledModelRow[];
    modelsListOk: boolean;
  }> {
    const now = Date.now();
    if (this.packDiscoveryCache && now - this.packDiscoveryCache.at < 15_000) {
      return this.packDiscoveryCache;
    }

    const cliPath = await this.installedCliPath();
    let env: Record<string, string> | undefined;
    if (cliPath) {
      try {
        env = await this.strataProcessEnv();
      } catch {
        env = undefined;
      }
    }
    let installDir: string | undefined;
    try {
      installDir = (await this.ensureStrataRuntimeWritable()).strataHome;
    } catch {
      installDir = undefined;
    }

    const result = await discoverStrataPacksOnDisk({
      ...(cliPath ? { cliPath } : {}),
      dataDir: this.paths.localEngineStrataDataDir,
      ...(installDir ? { installDir } : {}),
      ...(env ? { env } : {}),
    });
    const merged = new Map(result.map);
    if (this.config.packReady && this.config.activeFamilyId) {
      const active = this.config.activeFamilyId;
      if (merged.get(active) !== "ready" && merged.get(active) !== "partial") {
        const onDiskQuant = await scanStrataDataDirForReadyQuant(
          active,
          this.paths.localEngineStrataDataDir,
        );
        if (onDiskQuant) {
          merged.set(active, "ready");
        } else if (this.weStarted) {
          const probe = await this.deps.probeModels(
            HOME_STRATA_BASE,
            this.config.apiKey,
          );
          if (
            probe.running &&
            probe.keyAccepted &&
            this.probeServesActiveFamily(probe)
          ) {
            merged.set(active, "ready");
          }
        }
      }
    }

    // CLI list unavailable — trust persisted install ids unless byte scan says partial.
    if (!result.modelsListOk) {
      for (const id of this.config.installedFamilyIds ?? []) {
        if (merged.get(id) !== "partial") {
          merged.set(id, "ready");
        }
      }
    }

    await this.syncInstalledIdsFromDiscovery(merged, result.modelsListOk);
    const snapshot = {
      at: now,
      map: merged,
      installedModels: result.installedModels,
      modelsListOk: result.modelsListOk,
    };
    this.packDiscoveryCache = snapshot;
    return snapshot;
  }

  private async packsOnDisk(): Promise<Map<string, StrataPackDiskState>> {
    return (await this.refreshPackDiscovery()).map;
  }

  private async syncInstalledIdsFromDiscovery(
    map: Map<string, StrataPackDiskState>,
    modelsListOk: boolean,
  ): Promise<void> {
    const next = modelsListOk
      ? new Set(
          [...map.entries()]
            .filter(([, state]) => state === "ready")
            .map(([id]) => id),
        )
      : new Set(this.config.installedFamilyIds ?? []);
    if (!modelsListOk) {
      for (const [id, state] of map) {
        if (state === "ready") next.add(id);
        if (state === "partial") next.delete(id);
      }
    }

    const prev = [...(this.config.installedFamilyIds ?? [])].sort().join(",");
    const updated = [...next].sort().join(",");
    let configChanged = prev !== updated;
    if (configChanged) {
      this.config.installedFamilyIds = [...next];
    }

    if (
      modelsListOk &&
      this.config.activeFamilyId &&
      map.get(this.config.activeFamilyId) !== "ready" &&
      this.config.packReady
    ) {
      const onDiskQuant = await scanStrataDataDirForReadyQuant(
        this.config.activeFamilyId,
        this.paths.localEngineStrataDataDir,
      );
      if (!onDiskQuant) {
        this.config.packReady = false;
        configChanged = true;
      } else {
        map.set(this.config.activeFamilyId, "ready");
        if (!next.has(this.config.activeFamilyId)) {
          next.add(this.config.activeFamilyId);
          this.config.installedFamilyIds = [...next];
          configChanged = true;
        }
      }
    } else if (
      !modelsListOk &&
      this.config.activeFamilyId &&
      map.get(this.config.activeFamilyId) !== "ready" &&
      this.config.packReady
    ) {
      const onDiskQuant = await scanStrataDataDirForReadyQuant(
        this.config.activeFamilyId,
        this.paths.localEngineStrataDataDir,
      );
      if (onDiskQuant) {
        map.set(this.config.activeFamilyId, "ready");
        if (!next.has(this.config.activeFamilyId)) {
          next.add(this.config.activeFamilyId);
          this.config.installedFamilyIds = [...next];
          configChanged = true;
        }
      }
    }

    if (configChanged) {
      await this.save();
    }
  }

  private async catalogEntriesForUi(
    hw = detectHomeLocalHardware(),
  ): Promise<HomeStrataCatalogEntry[]> {
    const onDisk = await this.packsOnDisk();
    return listHomeStrataCatalogWithFit(hw).map((entry) => {
      const state = onDisk.get(entry.id);
      return {
        ...entry,
        ...(state
          ? { installed: true, packState: state }
          : { installed: false as const }),
      };
    });
  }

  private markPackInstalled(catalogId: string): void {
    const ids = new Set(this.config.installedFamilyIds ?? []);
    ids.add(catalogId);
    this.config.installedFamilyIds = [...ids];
    this.invalidatePackDiscovery();
  }

  async getCatalog(): Promise<{
    hardwareSummary: string;
    entries: HomeStrataCatalogEntry[];
  }> {
    const hw = detectHomeLocalHardware();
    return {
      hardwareSummary: hw.summary,
      entries: await this.catalogEntriesForUi(hw),
    };
  }

  /** Foreign listener on :18794 — routing health must fail closed. */
  async isBorrowedForRouting(): Promise<boolean> {
    const probe = await this.deps.probeModels(
      HOME_STRATA_BASE,
      this.config.apiKey,
    );
    if (probe.running && probe.keyAccepted && !this.weStarted) {
      this.weStarted = true;
    }
    return probe.running && !this.weStarted;
  }

  async getStatus(): Promise<HomeStrataStatus> {
    const cliPath = await this.installedCliPath();
    const cliInstalled = Boolean(cliPath);
    const probe = await this.deps.probeModels(
      HOME_STRATA_BASE,
      this.config.apiKey,
    );
    // Reclaim ownership when our pinned key is accepted after a daemon restart
    // (engine outlived the process). Rejected key ⇒ foreign/borrowed (V-STRATA-7).
    if (probe.running && probe.keyAccepted && !this.weStarted) {
      this.weStarted = true;
    }
    const provider = this.providers.getRecord(HOME_STRATA_PROVIDER_ID);
    const providerSelected = Boolean(provider?.enabled);
    const borrowed = probe.running && !this.weStarted;
    let phase = this.phase;
    if (this.jobPromise) {
      // keep installing/downloading/starting
    } else if (
      phase === "starting" ||
      phase === "downloading-model" ||
      phase === "stopping"
    ) {
      // WS/client can outlive a crashed job — heal orphan busy phases.
      phase = this.config.packReady ? "installed" : "idle";
      this.downloadProgress = undefined;
    } else if (this.lastError) {
      // Mesh: surface error until the next successful action clears lastError.
      phase = "error";
    } else if (!this.config.enabled) {
      phase = "disabled";
    } else if (probe.running && probe.modelCount === 0) {
      phase = "sleeping";
    } else if (probe.running) {
      phase = "serving";
    } else if (cliInstalled && this.config.packReady) {
      phase = "installed";
    } else if (cliInstalled) {
      phase = "installed";
    } else if (this.config.enabled) {
      phase = "idle";
    }
    this.phase = phase;
    await this.maybeReconcileStrataProviderRow();
    const hw = detectHomeLocalHardware();
    return {
      phase,
      enabled: this.config.enabled,
      cliInstalled,
      ...(this.config.cliVersion ? { cliVersion: this.config.cliVersion } : {}),
      packReady: this.config.packReady,
      running: probe.running,
      sleeping: probe.running && probe.modelCount === 0,
      borrowed,
      providerSelected,
      baseUrl: HOME_STRATA_BASE,
      port: HOME_STRATA_PORT,
      ...(this.config.activeFamilyId
        ? { activeFamilyId: this.config.activeFamilyId }
        : {}),
      ...(this.config.activeModelId ? { activeModelId: this.config.activeModelId } : {}),
      downloadRegion: this.config.downloadRegion,
      downloadRegionEffective: resolveHomeStrataDownloadRegion({
        preference: this.config.downloadRegion,
      }),
      operationInProgress: Boolean(this.jobPromise),
      ...(this.downloadProgress ? { download: this.downloadProgress } : {}),
      hardwareSummary: hw.summary,
      ...(this.lastError ? { lastError: this.lastError } : {}),
      catalog: await this.catalogEntriesForUi(hw),
    };
  }

  /** ModelScope when effective region is cn (download + start + boot). */
  private modelscopeEnv(): { STRATA_SOURCE: string } | undefined {
    if (
      resolveHomeStrataDownloadRegion({ preference: this.config.downloadRegion }) ===
      "cn"
    ) {
      return { STRATA_SOURCE: "modelscope" };
    }
    return undefined;
  }

  /**
   * Ensure Strata runtime dirs exist and are writable by this process.
   * Fail closed before spawn so we never hit a root-owned `~/.local/share`.
   */
  private async ensureStrataRuntimeWritable(): Promise<{
    xdgHome: string;
    strataHome: string;
    tmpDir: string;
    configHome: string;
    stateHome: string;
    cacheHome: string;
  }> {
    const xdgHome = this.paths.localEngineStrataXdgHome;
    const configHome = join(xdgHome, "config");
    const stateHome = join(xdgHome, "state");
    const cacheHome = join(xdgHome, "cache");
    const tmpDir = join(xdgHome, "tmp");
    const strataHome = join(xdgHome, "strata-home");
    const roots = [
      xdgHome,
      configHome,
      stateHome,
      cacheHome,
      tmpDir,
      strataHome,
      this.paths.localEngineStrataDataDir,
      this.paths.localEngineStrataArchivesDir,
      // Pre-create the components root Strata expects under XDG_DATA_HOME.
      join(xdgHome, "strata"),
      join(xdgHome, "strata", "components"),
    ];
    for (const dir of roots) {
      try {
        await mkdir(dir, { recursive: true });
        const probe = join(dir, ".envoyhome-write-probe");
        await writeFile(probe, "ok\n", { flag: "w" });
        await rm(probe, { force: true });
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        throw Object.assign(
          new Error(
            `envoyhome.strata_not_writable: cannot write ${dir} (${detail}). ` +
              `Fix ownership of the Home state directory, or run: sudo chown -R "$(whoami)" ~/.local/share`,
          ),
          { code: "bad_params" },
        );
      }
    }
    return { xdgHome, strataHome, tmpDir, configHome, stateHome, cacheHome };
  }

  /**
   * Env for every strata-control spawn: isolate XDG + STRATA_HOME + TMPDIR under
   * Home state so a root-owned `~/.local/share` cannot fail launch/download.
   */
  private async strataProcessEnv(
    extra?: Record<string, string>,
  ): Promise<Record<string, string>> {
    const dirs = await this.ensureStrataRuntimeWritable();
    return {
      XDG_DATA_HOME: dirs.xdgHome,
      XDG_CONFIG_HOME: dirs.configHome,
      XDG_STATE_HOME: dirs.stateHome,
      XDG_CACHE_HOME: dirs.cacheHome,
      STRATA_HOME: dirs.strataHome,
      TMPDIR: dirs.tmpDir,
      ...(this.modelscopeEnv() ?? {}),
      ...extra,
    };
  }

  private friendlyCliError(message: string): string {
    if (!isStrataAccessError(message)) return message;
    return (
      "Strata could not write its engine files. EnvoyHome isolates them under " +
      "local-engine/strata-xdg — tap Repair access, then Download again. " +
      "If you still see ~/.local/share/strata, run: sudo chown \"$(whoami)\" ~/.local/share"
    );
  }

  /**
   * Re-create writable runtime dirs and best-effort `strata repair-access`
   * under Home's XDG (never requires touching a root-owned ~/.local/share).
   */
  async repairAccess(): Promise<{ ok: true; message: string }> {
    await this.ensureStrataRuntimeWritable();
    const cliPath = await this.installedCliPath();
    let cliNote = "runtime dirs ready";
    if (cliPath) {
      const result = await runStrataCli(cliPath, ["repair-access"], {
        timeoutMs: 60_000,
        env: await this.strataProcessEnv(),
      });
      if (result.ok) {
        cliNote = "runtime dirs ready; strata repair-access ok";
      } else if (result.kind === "cli-error") {
        // Older CLI pins may lack the verb — dirs alone are enough for Home.
        cliNote = `runtime dirs ready; repair-access: ${result.message.slice(0, 120)}`;
      } else {
        cliNote = `runtime dirs ready; repair-access skipped (${result.kind})`;
      }
    }
    this.lastError = undefined;
    if (!this.jobPromise) {
      const cli = await this.installedCliPath();
      if (!cli) this.phase = "disabled";
      else this.phase = this.config.packReady ? "installed" : "idle";
    }
    return { ok: true, message: cliNote };
  }

  private startDownloadDirPoll(
    dataDir: string,
    /** Expected pack bytes (prefer `strata --plan` size over catalog approx). */
    expectedBytes: number,
    label: string,
    familyId?: string,
    /** Bytes already on disk before this pack — progress = growth only. */
    baselineBytes = 0,
    source?: string,
  ): () => void {
    this.downloadProgress = {
      phase: "downloading-model",
      label,
      fraction: 0,
      ...(familyId ? { familyId } : {}),
      ...(source ? { source } : {}),
    };
    let stopped = false;
    const timer = setInterval(() => {
      void (async () => {
        if (stopped || expectedBytes <= 0) return;
        const size = await dirSizeBytes(dataDir);
        if (stopped || !this.downloadProgress) return;
        const grown = Math.max(0, size - baselineBytes);
        const raw = grown / expectedBytes;
        // Cap never reaches 100% while CLI still runs (extract / load / serve).
        // Once disk ≈ expected size, drop % and show "finalizing" so UI does not
        // look stuck at 99% for minutes.
        if (raw >= 0.99) {
          this.downloadProgress = {
            phase: "finalizing",
            label: "Finishing pack…",
            ...(familyId ? { familyId } : {}),
            ...(source ? { source } : {}),
          };
          this.progress({
            stage: "model",
            status: "finalizing",
            ...(familyId ? { familyId } : {}),
          });
          return;
        }
        this.downloadProgress = {
          ...this.downloadProgress,
          phase: "downloading-model",
          label,
          fraction: Math.min(0.98, raw),
          ...(source ? { source } : {}),
        };
        this.progress({
          stage: "model",
          status: "progress",
          fraction: this.downloadProgress.fraction,
          ...(familyId ? { familyId } : {}),
        });
      })();
    }, DOWNLOAD_PROGRESS_POLL_MS);
    timer.unref?.();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }

  async setDownloadRegion(region: HomeStrataDownloadRegion): Promise<void> {
    this.config.downloadRegion = region;
    await this.save();
  }

  async install(): Promise<{ ok: true }> {
    if (this.jobPromise) {
      throw Object.assign(new Error("strata job already in progress"), {
        code: "bad_params",
      });
    }
    // Fail closed on a non-writable Home state tree before detaching the job.
    await this.ensureStrataRuntimeWritable();
    const controller = new AbortController();
    const epoch = this.jobEpoch;
    this.job = controller;
    this.phase = "installing-cli";
    this.lastError = undefined;
    this.config.enabled = true;
    await this.save();
    this.progress({ stage: "cli", status: "started" });

    this.jobPromise = this.runInstall(controller.signal, epoch).finally(() => {
      this.job = null;
      this.jobPromise = null;
    });
    // Detached — return immediately; UI polls status.
    void this.jobPromise;
    return { ok: true };
  }

  /** True when the job was cancelled or invalidated by uninstall/clear. */
  private jobStale(signal: AbortSignal, epoch: number): boolean {
    return signal.aborted || epoch !== this.jobEpoch;
  }

  /** Abort install/download/start streaming work and wait for the job promise to settle. */
  private async settleInFlightJob(waitMs = 90_000): Promise<boolean> {
    const hadJob = Boolean(this.jobPromise || this.job);
    if (!hadJob) return false;
    this.jobEpoch += 1;
    abortActiveStrataCliStreaming();
    this.job?.abort();
    this.downloadProgress = undefined;
    const pending = this.jobPromise;
    if (pending) {
      await Promise.race([
        pending.catch(() => undefined),
        new Promise<void>((resolve) => {
          const t = setTimeout(resolve, waitMs);
          t.unref?.();
        }),
      ]);
    }
    this.job = null;
    this.jobPromise = null;
    this.phase = this.config.packReady ? "installed" : "idle";
    this.invalidatePackDiscovery();
    return true;
  }

  private async runInstall(signal: AbortSignal, epoch: number): Promise<void> {
    try {
      const platform = detectLocalPlatform();
      const asset = resolveHomeStrataControlAsset(platform);
      if (!asset) {
        throw new Error("envoyhome.strata_platform_unsupported");
      }
      await mkdir(this.paths.localEngineDir, { recursive: true });
      const free = await this.deps.freeBytes(this.paths.localEngineDir);
      if (free !== undefined && free < HOME_STRATA_MIN_FREE_BYTES) {
        throw new Error(
          `envoyhome.strata_disk_insufficient: need ${HOME_STRATA_MIN_FREE_BYTES} free`,
        );
      }
      await mkdir(this.paths.localEngineStrataArchivesDir, { recursive: true });
      // Versionless local name matches the CDN object so ops can overwrite the
      // site without an app pin bump; GitHub still serves the versioned URL.
      // Peer: EnvoyMesh envoy-local-strata-install.ts
      const archiveName =
        homeStrataControlCdnArchiveName(asset.platformKey) || asset.archiveName;
      const archivePath = join(
        this.paths.localEngineStrataArchivesDir,
        archiveName,
      );

      // Cached bytes that still match the GitHub pin are reused; anything else
      // is dropped so we can re-fetch (CDN may have moved past the pin).
      // CDN may skip pin sha (site-only bumps); GitHub/proxy always fail-closed.
      let integrity: "verified" | "cdn-trusted" | "pending" = "pending";
      if (existsSync(archivePath)) {
        try {
          const cachedSha = await this.deps.sha256File(archivePath);
          assertHomeStrataSha256(cachedSha, asset.sha256, archiveName);
          integrity = "verified";
        } catch {
          await rm(archivePath, { force: true });
        }
      }

      if (integrity === "pending") {
        const urls = resolveHomeStrataControlDownloadUrls(asset, {
          region: this.config.downloadRegion,
        });
        let lastErr: unknown;
        let downloadedFrom: string | undefined;
        for (const url of urls) {
          if (this.jobStale(signal, epoch)) throw new Error("cancelled");
          try {
            // Cross-mirror resume is unsafe when CDN bytes can diverge from the pin.
            await rm(archivePath, { force: true });
            this.progress({ stage: "cli", status: "downloading", urlHost: hostOf(url) });
            await this.deps.downloadFile(url, archivePath, signal);
            const st = await stat(archivePath);
            if (st.size < HOME_STRATA_MIN_ARCHIVE_BYTES) {
              throw new Error("envoyhome.strata_download_failed: archive too small");
            }
            downloadedFrom = url;
            break;
          } catch (err) {
            lastErr = err;
            await rm(archivePath, { force: true });
          }
        }
        if (!downloadedFrom) {
          throw lastErr ?? new Error("envoyhome.strata_download_failed");
        }
        integrity = isHomeStrataCdnUrl(downloadedFrom) ? "cdn-trusted" : "pending";
      }

      const archiveStat = await stat(archivePath);
      if (archiveStat.size < HOME_STRATA_MIN_ARCHIVE_BYTES) {
        await rm(archivePath, { force: true });
        throw new Error("envoyhome.strata_download_failed: archive too small");
      }

      if (integrity === "pending") {
        this.progress({ stage: "cli", status: "verifying" });
        const actualSha = await this.deps.sha256File(archivePath);
        try {
          assertHomeStrataSha256(actualSha, asset.sha256, archiveName);
          integrity = "verified";
        } catch (err) {
          await rm(archivePath, { force: true });
          throw err;
        }
      } else if (integrity === "cdn-trusted") {
        this.progress({
          stage: "cli",
          status: "cdn-trusted",
          note: "EnvoyMesh download mirror",
        });
      }

      if (this.jobStale(signal, epoch)) throw new Error("cancelled");
      this.progress({ stage: "cli", status: "extracting" });
      const incoming = `${this.paths.localEngineStrataDir}.incoming`;
      await this.deps.extractArchive(archivePath, incoming, asset.archiveKind);
      // Extract may ignore abort — refuse to plant if cancelled/uninstalled mid-extract.
      if (this.jobStale(signal, epoch)) {
        await rm(incoming, { recursive: true, force: true }).catch(() => undefined);
        throw new Error("cancelled");
      }
      const cli = await resolveStrataCliPathAsync(incoming);
      if (!cli) {
        throw new Error("envoyhome.strata_extract_failed: strata binary missing");
      }
      await rm(this.paths.localEngineStrataDir, { recursive: true, force: true });
      await rename(incoming, this.paths.localEngineStrataDir);
      if (this.jobStale(signal, epoch)) {
        // Uninstall raced the rename — remove what we just planted.
        await rm(this.paths.localEngineStrataDir, { recursive: true, force: true }).catch(
          () => undefined,
        );
        throw new Error("cancelled");
      }
      const finalCli = await resolveStrataCliPathAsync(this.paths.localEngineStrataDir);
      if (!finalCli) {
        throw new Error("envoyhome.strata_extract_failed: strata binary missing after move");
      }
      const smokeEnv = await this.strataProcessEnv();
      const smoke = await runStrataCli(finalCli, ["--version"], {
        raw: true,
        timeoutMs: 30_000,
        env: smokeEnv,
      });
      if (!smoke.ok) {
        await rm(this.paths.localEngineStrataDir, { recursive: true, force: true }).catch(
          () => undefined,
        );
        const detail =
          smoke.kind === "spawn-failed" || smoke.kind === "timeout"
            ? `${smoke.kind}: ${smoke.message}`
            : smoke.kind === "bad-output"
              ? `bad-output: ${smoke.raw.slice(0, 200)}`
              : smoke.kind;
        throw new Error(
          `envoyhome.strata_extract_failed: installed CLI did not run (${detail})`,
        );
      }
      const verLine = smoke.raw
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length > 0);
      this.config.cliVersion = verLine ?? asset.controlVersion;
      this.config.enabled = true;
      await this.save();
      this.phase = "installed";
      this.progress({ stage: "cli", status: "done", cliVersion: this.config.cliVersion });
      this.logger?.info(`strata-control installed ${this.config.cliVersion}`);
    } catch (err) {
      const message = err instanceof Error ? err.message.slice(0, 300) : String(err);
      const cancelled = message === "cancelled" || signal.aborted || epoch !== this.jobEpoch;
      if (cancelled) {
        this.phase = this.config.enabled ? "idle" : "disabled";
        this.progress({ stage: "cli", status: "cancelled" });
        return;
      }
      this.phase = "error";
      this.lastError = {
        kind: "install-failed",
        message,
      };
      this.progress({ stage: "cli", status: "failed", error: this.lastError.message });
    }
  }

  async downloadModel(familyId: string): Promise<{ ok: true }> {
    if (this.jobPromise) {
      throw Object.assign(new Error("strata job already in progress"), {
        code: "bad_params",
      });
    }
    await this.ensureStrataRuntimeWritable();
    const family = getHomeStrataCatalogFamily(familyId);
    if (!family) {
      throw Object.assign(new Error(`unknown strata family ${familyId}`), {
        code: "bad_params",
      });
    }
    const cliPath = await this.installedCliPath();
    if (!cliPath) {
      throw Object.assign(new Error("strata CLI not installed"), { code: "bad_params" });
    }
    // Fail closed on a foreign listener before we launch (same as start).
    const preProbe = await this.deps.probeModels(HOME_STRATA_BASE, this.config.apiKey);
    if (preProbe.running && preProbe.keyAccepted && !this.weStarted) {
      this.weStarted = true;
    }
    if (preProbe.running && !this.weStarted) {
      throw Object.assign(
        new Error("envoyhome.strata_borrowed: port 18794 already in use"),
        { code: "bad_params" },
      );
    }
    const apiKey = await this.ensureApiKey();
    const controller = new AbortController();
    const epoch = this.jobEpoch;
    this.job = controller;
    this.phase = "downloading-model";
    this.lastError = undefined;
    const launch = this.launchSpecForCatalogId(familyId);
    this.config.activeFamilyId = familyId;
    this.config.activeLaunchQuant = launch.model;
    // Drop prior pack's served id immediately (Model Provider card must not keep Qwen
    // after the operator picks Inkling).
    this.config.activeModelId = family.id;
    await this.save();
    try {
      const existing = this.providers.getRecord(HOME_STRATA_PROVIDER_ID);
      if (existing) {
        await this.providers.setProvider({
          id: HOME_STRATA_PROVIDER_ID,
          kind: "local_openai_compat",
          label: `Strata · ${family.label}`,
          baseUrl: HOME_STRATA_BASE,
          model: family.id,
          // Keep enabled state until Use Strata now / download finish re-registers.
          enabled: existing.enabled === true,
          placement: "local",
          supportsTools: true,
        });
      }
    } catch {
      // best effort — download continues even if the row update fails
    }
    this.progress({ stage: "model", status: "started", familyId });

    this.jobPromise = this.runDownloadModel(
      cliPath,
      { ...launch, label: family.label },
      apiKey,
      controller.signal,
      epoch,
    ).finally(() => {
      this.job = null;
      this.jobPromise = null;
    });
    void this.jobPromise;
    return { ok: true };
  }

  private launchSpecForCatalogId(catalogId: string): HomeStrataLaunchSpec {
    const base = getHomeStrataCatalogFamily(catalogId);
    if (!base) {
      throw Object.assign(new Error(`unknown strata family ${catalogId}`), {
        code: "bad_params",
      });
    }
    const spec = resolveHomeStrataLaunchSpec(
      catalogId,
      base.family,
      detectHomeLocalHardware(),
    );
    if (!spec) {
      throw Object.assign(new Error(`no strata quant for ${catalogId}`), {
        code: "bad_params",
      });
    }
    return spec;
  }

  private async resolveInstalledLaunchQuant(
    catalogId: string,
  ): Promise<string | undefined> {
    const discovery = await this.refreshPackDiscovery();
    const cliPath = await this.installedCliPath();
    try {
      const dirs = await this.ensureStrataRuntimeWritable();
      return await resolveInstalledStrataLaunchQuant({
        ...(cliPath ? { cliPath } : {}),
        catalogId,
        installDir: dirs.strataHome,
        dataDir: this.paths.localEngineStrataDataDir,
        installedModels: discovery.installedModels,
        env: await this.strataProcessEnv(),
      });
    } catch {
      try {
        return await scanStrataDataDirForReadyQuant(
          catalogId,
          this.paths.localEngineStrataDataDir,
        );
      } catch {
        return undefined;
      }
    }
  }

  /**
   * Launch target for the active pack: use weights on disk / installed configs only.
   * Never silently substitute the hardware-tier pick (SQ-20 on a 64 GB Mac) — that
   * triggers Hugging Face fetches for files you do not have (e.g. SQv2-20).
   */
  private async launchSpecForActivePack(): Promise<HomeStrataLaunchSpec | undefined> {
    const id = this.config.activeFamilyId;
    if (!id) return undefined;
    const spec = this.launchSpecForCatalogId(id);
    const hardwareModel = spec.model;
    const installedQuant = await this.resolveInstalledLaunchQuant(id);
    if (installedQuant) {
      if (this.config.activeLaunchQuant !== installedQuant) {
        this.config.activeLaunchQuant = installedQuant;
        await this.save();
      }
      return { ...spec, model: installedQuant };
    }

    const persisted = this.config.activeLaunchQuant?.trim();
    if (persisted && persisted !== hardwareModel) {
      return { ...spec, model: persisted };
    }

    const thoughtInstalled =
      this.config.packReady ||
      (this.config.installedFamilyIds?.includes(id) ?? false);
    if (thoughtInstalled) {
      throw Object.assign(
        new Error(
          `envoyhome.strata_no_local_pack: no complete ${id} pack on disk (Strata would download ${hardwareModel} from the network). ` +
            "Use Remove pack, clear partial files under local-engine/strata-data, then Download again — or fix network access if you intend to fetch a larger tier.",
        ),
        { code: "bad_params" },
      );
    }

    if (persisted) return { ...spec, model: persisted };
    return spec;
  }

  private async runDownloadModel(
    cliPath: string,
    launch: HomeStrataLaunchSpec & { label?: string },
    apiKey: string,
    signal: AbortSignal,
    epoch: number,
  ): Promise<void> {
    let stopPoll: (() => void) | undefined;
    try {
      if (this.jobStale(signal, epoch)) throw new Error("cancelled");
      await mkdir(this.paths.localEngineStrataDataDir, { recursive: true });

      const familyLabel = launch.label ?? launch.family;
      const planArgs = buildStrataLaunchArgs({
        family: launch.family,
        model: launch.model,
        dataDir: this.paths.localEngineStrataDataDir,
        apiKey,
        plan: true,
      });
      const launchArgs = buildStrataLaunchArgs({
        family: launch.family,
        model: launch.model,
        dataDir: this.paths.localEngineStrataDataDir,
        port: HOME_STRATA_PORT,
        apiKey,
      });
      // Ensure port is Home-only (V-STRATA-3).
      if (!launchArgs.includes(String(HOME_STRATA_PORT))) {
        throw new Error("envoyhome.strata_bad_params: missing Home Strata port");
      }
      if (launchArgs.includes("18790") || launchArgs.includes("18791")) {
        throw new Error("envoyhome.strata_bad_params: Mesh ports refused");
      }

      const region = resolveHomeStrataDownloadRegion({
        preference: this.config.downloadRegion,
      });
      const attempts = resolveHomeStrataPackSourceAttempts(region);
      let lastFailMessage = "";
      let launched = false;

      for (let i = 0; i < attempts.length; i++) {
        const attempt = attempts[i]!;
        if (this.jobStale(signal, epoch)) throw new Error("cancelled");

        const isRetry = i > 0;
        this.downloadProgress = {
          phase: isRetry ? "fallback" : "preparing",
          label: isRetry
            ? `Falling back to ${attempt.label}`
            : `Preparing ${familyLabel}`,
          familyId: launch.catalogId,
          source: attempt.label,
        };
        this.progress({
          stage: "model",
          status: isRetry ? "fallback" : "preparing",
          familyId: launch.catalogId,
          // Human label (matches downloadProgress.source) — UI shows this live.
          source: attempt.label,
        });

        // Explicit STRATA_SOURCE / HF_ENDPOINT override region ModelScope default.
        const cliEnv = await this.strataProcessEnv(attempt.env);
        const planResult = await runStrataCli(cliPath, planArgs, {
          timeoutMs: 120_000,
          env: cliEnv,
        });
        if (this.jobStale(signal, epoch)) throw new Error("cancelled");
        if (!planResult.ok) {
          const msg =
            planResult.kind === "cli-error"
              ? this.friendlyCliError(planResult.message)
              : `strata plan failed (${planResult.kind})`;
          lastFailMessage = msg;
          if (
            i + 1 < attempts.length &&
            isHomeStrataPackSourceFailoverable(msg, planResult.kind)
          ) {
            continue;
          }
          throw new Error(msg);
        }
        const need =
          parseStrataPlanBytes(planResult.data) ??
          Math.round(launch.approxBytes * 1.15);
        const free = await this.deps.freeBytes(this.paths.localEngineStrataDataDir);
        if (free !== undefined && free < need) {
          throw new Error(
            `envoyhome.strata_disk_insufficient: need ~${need} bytes free`,
          );
        }

        // Growth-only progress — existing packs in strata-data must not inflate %.
        // Prefer plan `need` so the bar does not hit 99% long before bytes finish.
        stopPoll?.();
        stopPoll = undefined;
        const baselineBytes = await dirSizeBytes(this.paths.localEngineStrataDataDir);
        stopPoll = this.startDownloadDirPoll(
          this.paths.localEngineStrataDataDir,
          need,
          `Downloading ${familyLabel}`,
          launch.catalogId,
          baselineBytes,
          attempt.label,
        );
        this.phase = "downloading-model";
        const result = await runStrataCliStreaming(cliPath, launchArgs, {
          signal,
          timeoutMs: 6 * 60 * 60 * 1000,
          env: cliEnv,
        });
        stopPoll();
        stopPoll = undefined;
        if (this.jobStale(signal, epoch)) throw new Error("cancelled");
        if (!result.ok) {
          const msg =
            result.kind === "cli-error"
              ? this.friendlyCliError(result.message)
              : result.kind === "aborted"
                ? "cancelled"
                : `strata launch failed (${result.kind})`;
          lastFailMessage = msg;
          if (msg === "cancelled") throw new Error("cancelled");
          if (
            i + 1 < attempts.length &&
            isHomeStrataPackSourceFailoverable(msg, result.kind)
          ) {
            continue;
          }
          throw new Error(msg);
        }
        launched = true;
        break;
      }

      if (!launched) {
        throw new Error(lastFailMessage || "strata download failed");
      }

      this.phase = "starting";
      this.downloadProgress = {
        phase: "starting",
        label: `Starting ${familyLabel}`,
        familyId: launch.catalogId,
      };
      this.progress({ stage: "model", status: "starting", familyId: launch.catalogId });
      await this.deps.waitForReady({
        baseUrl: HOME_STRATA_BASE,
        apiKey,
        deadlineMs: this.deps.readyDeadlineMs,
        signal,
      });
      if (this.jobStale(signal, epoch)) throw new Error("cancelled");
      this.weStarted = true;
      this.config.packReady = true;
      this.markPackInstalled(launch.catalogId);
      const installedQuant = await this.resolveInstalledLaunchQuant(launch.catalogId);
      if (installedQuant) {
        this.config.activeLaunchQuant = installedQuant;
      }
      this.config.enabled = true;
      await this.save();
      // Preserve selection if Use Strata now was already on — do not silently
      // deselect under Local only (would soft-fallback to cloud).
      const alreadyOn =
        this.providers.getRecord(HOME_STRATA_PROVIDER_ID)?.enabled === true;
      await this.registerProviderRow(apiKey, alreadyOn);
      this.downloadProgress = undefined;
      this.phase = "serving";
      this.progress({ stage: "model", status: "done", familyId: launch.catalogId });
    } catch (err) {
      stopPoll?.();
      this.downloadProgress = undefined;
      const message = err instanceof Error ? err.message.slice(0, 300) : String(err);
      const cancelled = message === "cancelled" || signal.aborted || epoch !== this.jobEpoch;
      if (cancelled) {
        this.phase = this.config.packReady ? "installed" : "idle";
        this.progress({ stage: "model", status: "cancelled" });
        return;
      }
      this.phase = "error";
      this.lastError = {
        kind: "download-failed",
        message: this.friendlyCliError(message),
      };
      this.progress({
        stage: "model",
        status: "failed",
        error: this.lastError.message,
      });
    }
  }

  /**
   * Launch + wait for `/v1/models` readiness. Shared by start, download, useNow.
   * Caller owns jobPromise / abort signal.
   */
  private async runLaunchAndWait(
    cliPath: string,
    launch: HomeStrataLaunchSpec,
    apiKey: string,
    signal: AbortSignal,
    opts?: { timeoutMs?: number },
  ): Promise<void> {
    const args = buildStrataLaunchArgs({
      family: launch.family,
      model: launch.model,
      dataDir: this.paths.localEngineStrataDataDir,
      port: HOME_STRATA_PORT,
      apiKey,
    });
    if (!args.includes(String(HOME_STRATA_PORT))) {
      throw new Error("envoyhome.strata_bad_params: missing Home Strata port");
    }
    if (args.includes("18790") || args.includes("18791")) {
      throw new Error("envoyhome.strata_bad_params: Mesh ports refused");
    }
    const streamOpts: Parameters<typeof runStrataCliStreaming>[2] = {
      signal,
      timeoutMs: opts?.timeoutMs ?? 30 * 60 * 1000,
      env: await this.strataProcessEnv(),
    };
    const result = await runStrataCliStreaming(cliPath, args, streamOpts);
    if (!result.ok) {
      throw new Error(
        result.kind === "cli-error"
          ? this.friendlyCliError(result.message)
          : result.kind === "aborted"
            ? "cancelled"
            : `strata launch failed (${result.kind})`,
      );
    }
    this.phase = "starting";
    await this.deps.waitForReady({
      baseUrl: HOME_STRATA_BASE,
      apiKey,
      deadlineMs: this.deps.readyDeadlineMs,
      signal,
    });
    if (signal.aborted) throw new Error("cancelled");
    this.weStarted = true;
    this.phase = "serving";
  }

  async start(): Promise<{ ok: true }> {
    if (this.jobPromise) {
      throw Object.assign(new Error("strata job already in progress"), {
        code: "bad_params",
      });
    }
    const cliPath = await this.installedCliPath();
    if (!cliPath || !this.config.packReady || !this.config.activeFamilyId) {
      throw Object.assign(new Error("strata pack not ready"), { code: "bad_params" });
    }
    const packLaunch = await this.launchSpecForActivePack();
    if (!packLaunch) {
      throw Object.assign(new Error("unknown active family"), { code: "bad_params" });
    }
    const family = getHomeStrataCatalogFamily(this.config.activeFamilyId);
    if (!family) {
      throw Object.assign(new Error("unknown active family"), { code: "bad_params" });
    }
    const apiKey = await this.ensureApiKey();
    const probe = await this.deps.probeModels(HOME_STRATA_BASE, apiKey);
    if (probe.running && probe.keyAccepted && !this.weStarted) {
      this.weStarted = true;
    }
    if (probe.running && !this.weStarted) {
      throw Object.assign(
        new Error("envoyhome.strata_borrowed: port 18794 already in use"),
        { code: "bad_params" },
      );
    }
    if (probe.running && this.probeServesActiveFamily(probe)) {
      // Owner Start = want-to-use (Design 2026-12-13o) — select even when already warm.
      if (this.deps.clearOtherLocals) {
        await this.deps.clearOtherLocals();
      }
      this.config.enabled = true;
      this.lastError = undefined;
      await this.save();
      await this.registerProviderRow(apiKey, true);
      return { ok: true };
    }
    if (probe.running) {
      // Serving a different pack than the selected family (e.g. Qwen still
      // loaded after the operator picked Inkling) — stop and launch the pack.
      await this.haltSidecar();
    }

    await this.ensureStrataRuntimeWritable();
    const controller = new AbortController();
    const epoch = this.jobEpoch;
    this.job = controller;
    this.phase = "starting";
    this.lastError = undefined;
    // Select as local before detach (same shape as useNow) so Desktop can offer Local only.
    this.config.enabled = true;
    await this.save();
    // Select only after the active pack is serving — early register used the catalog
    // model id while another pack was still on :18794 (HTTP 404 model_not_found).
    this.progress({ stage: "engine", status: "started", familyId: family.id });
    this.jobPromise = (async () => {
      try {
        await this.runLaunchAndWait(cliPath, packLaunch, apiKey, controller.signal);
        if (this.jobStale(controller.signal, epoch) || !this.config.enabled) {
          try {
            await this.haltSidecar();
          } catch {
            // best effort
          }
          this.progress({ stage: "engine", status: "cancelled" });
          return;
        }
        if (this.deps.clearOtherLocals) {
          await this.deps.clearOtherLocals();
        }
        if (this.jobStale(controller.signal, epoch)) throw new Error("cancelled");
        await this.registerProviderRow(apiKey, true);
        this.progress({ stage: "engine", status: "done", familyId: family.id });
      } catch (err) {
        const message = err instanceof Error ? err.message.slice(0, 300) : String(err);
        const cancelled =
          message === "cancelled" || controller.signal.aborted || epoch !== this.jobEpoch;
        if (cancelled) {
          this.phase = this.config.packReady ? "installed" : "idle";
          await this.deselectStrataProviderRow();
          this.progress({ stage: "engine", status: "cancelled" });
          return;
        }
        this.phase = "error";
        this.lastError = {
          kind: "start-failed",
          message: this.friendlyCliError(message),
        };
        await this.deselectStrataProviderRow();
        this.progress({
          stage: "engine",
          status: "failed",
          error: this.lastError.message,
        });
      }
    })().finally(() => {
      this.job = null;
      this.jobPromise = null;
    });
    // Detached — desktop RPC timeout must not abort a multi-minute load.
    void this.jobPromise;
    return { ok: true };
  }

  /**
   * Stop our engine before pack delete — short CLI timeout, then kill :18794 if
   * Windows `strata.cmd --stop` failed (spawn / hung) while weights stay locked.
   */
  private async stopEngineBestEffort(): Promise<void> {
    const cliPath = await this.installedCliPath();
    if (cliPath) {
      try {
        const args = buildStrataLaunchArgs({
          family: "x",
          dataDir: this.paths.localEngineStrataDataDir,
          apiKey: this.config.apiKey ?? "x",
          stop: true,
        });
        await runStrataCli(cliPath, args, {
          timeoutMs: 20_000,
          env: await this.strataProcessEnv(),
        });
      } catch {
        /* ignore — port kill below when still listening */
      }
    }
    const probe = await this.deps.probeModels(
      HOME_STRATA_BASE,
      this.config.apiKey,
    );
    if (probe.running && this.weStarted) {
      await killStrataListenerOnPort(HOME_STRATA_PORT);
    }
    this.weStarted = false;
    this.phase = this.config.packReady ? "installed" : "idle";
    await this.deselectStrataProviderRow();
  }

  /**
   * Stop sidecar + deselect provider — does **not** clear `config.enabled` (daemon shutdown / internal).
   * Owner **Stop** uses `stop()` so boot restore respects last intent (V-LLM-13 / `2026-12-15x`).
   */
  private async haltSidecar(): Promise<void> {
    const status = await this.getStatus();
    if (status.borrowed) {
      throw Object.assign(
        new Error("envoyhome.strata_borrowed: refuse stop of foreign server"),
        { code: "bad_params" },
      );
    }
    const cliPath = await this.installedCliPath();
    if (!cliPath) {
      this.weStarted = false;
      this.phase = this.config.packReady ? "installed" : "idle";
      await this.deselectStrataProviderRow();
      return;
    }
    // Idle CLI — do not spawn `--stop` (can hang ~60s and starve uninstall RPCs).
    if (!status.running && !this.weStarted) {
      this.phase = this.config.packReady ? "installed" : "idle";
      await this.deselectStrataProviderRow();
      return;
    }
    this.phase = "stopping";
    const args = buildStrataLaunchArgs({
      family: "x",
      dataDir: this.paths.localEngineStrataDataDir,
      apiKey: this.config.apiKey ?? "x",
      stop: true,
    });
    await runStrataCli(cliPath, args, {
      timeoutMs: 60_000,
      env: await this.strataProcessEnv(),
    });
    this.weStarted = false;
    this.phase = this.config.packReady ? "installed" : "idle";
    await this.deselectStrataProviderRow();
  }

  /** Owner Stop — halt and persist opt-out for `restoreOnBoot`. */
  async stop(): Promise<{ ok: true }> {
    await this.haltSidecar();
    this.config.enabled = false;
    await this.save();
    await writeLaunchPreference(this.paths, "cloud");
    return { ok: true };
  }

  private async markLaunchLocal(): Promise<void> {
    await writeLaunchPreference(this.paths, "local");
  }

  async useNow(): Promise<{ ok: true; providerId: string }> {
    if (!this.config.packReady) {
      throw Object.assign(new Error("strata pack not ready"), { code: "bad_params" });
    }
    if (this.jobPromise) {
      throw Object.assign(new Error("strata job already in progress"), {
        code: "bad_params",
      });
    }
    const apiKey = await this.ensureApiKey();
    // Borrowed check BEFORE clearing other locals — never leave the user with no engine.
    const probe = await this.deps.probeModels(HOME_STRATA_BASE, apiKey);
    if (probe.running && probe.keyAccepted && !this.weStarted) {
      this.weStarted = true;
    }
    if (probe.running && !this.weStarted) {
      throw Object.assign(
        new Error("envoyhome.strata_borrowed: port 18794 already in use"),
        { code: "bad_params" },
      );
    }

    if (probe.running && this.probeServesActiveFamily(probe)) {
      // Strata already ready — safe to tear down other locals before register.
      if (this.deps.clearOtherLocals) {
        await this.deps.clearOtherLocals();
      }
      this.config.enabled = true;
      this.lastError = undefined;
      await this.save();
      await this.registerProviderRow(apiKey, true);
      return { ok: true, providerId: HOME_STRATA_PROVIDER_ID };
    }
    if (probe.running) {
      await this.haltSidecar();
    }

    // Engine not up — detach start + enable so desktop RPC does not time out.
    // Do NOT clearOtherLocals until launch succeeds (avoid leaving the user with no engine).
    const cliPath = await this.installedCliPath();
    const family = this.config.activeFamilyId
      ? getHomeStrataCatalogFamily(this.config.activeFamilyId)
      : undefined;
    const packLaunch = await this.launchSpecForActivePack();
    if (!cliPath || !family || !packLaunch) {
      throw Object.assign(new Error("strata pack not ready"), { code: "bad_params" });
    }
    const controller = new AbortController();
    const epoch = this.jobEpoch;
    this.job = controller;
    this.phase = "starting";
    this.lastError = undefined;
    this.config.enabled = true;
    await this.save();
    this.progress({ stage: "use-now", status: "started", familyId: family.id });
    this.jobPromise = (async () => {
      try {
        await this.runLaunchAndWait(cliPath, packLaunch, apiKey, controller.signal);
        if (this.jobStale(controller.signal, epoch) || !this.config.enabled) {
          // Switched away (clearAsLocalEngine) or uninstalled mid-launch.
          try {
            await this.haltSidecar();
          } catch {
            // best effort
          }
          this.progress({ stage: "use-now", status: "cancelled" });
          return;
        }
        if (this.deps.clearOtherLocals) {
          await this.deps.clearOtherLocals();
        }
        if (this.jobStale(controller.signal, epoch)) throw new Error("cancelled");
        await this.registerProviderRow(apiKey, true);
        this.progress({ stage: "use-now", status: "done", familyId: family.id });
      } catch (err) {
        const message = err instanceof Error ? err.message.slice(0, 300) : String(err);
        const cancelled =
          message === "cancelled" || controller.signal.aborted || epoch !== this.jobEpoch;
        if (cancelled) {
          this.phase = this.config.packReady ? "installed" : "idle";
          this.progress({ stage: "use-now", status: "cancelled" });
          return;
        }
        this.phase = "error";
        this.lastError = {
          kind: "start-failed",
          message,
        };
        this.progress({
          stage: "use-now",
          status: "failed",
          error: this.lastError.message,
        });
      }
    })().finally(() => {
      this.job = null;
      this.jobPromise = null;
    });
    void this.jobPromise;
    return { ok: true, providerId: HOME_STRATA_PROVIDER_ID };
  }

  async uninstall(opts?: { deleteModels?: boolean }): Promise<{ ok: true }> {
    // Invalidate in-flight jobs first so a late extract/rename cannot re-plant.
    await this.settleInFlightJob(60_000);
    this.downloadProgress = undefined;

    const probe = await this.deps.probeModels(HOME_STRATA_BASE, this.config.apiKey);
    if (probe.running && probe.keyAccepted && !this.weStarted) {
      this.weStarted = true;
    }
    // Mesh parity: refuse while a foreign listener owns :18794 (V-STRATA-7).
    if (probe.running && !this.weStarted) {
      throw Object.assign(
        new Error("envoyhome.strata_borrowed: refuse uninstall while foreign server holds :18794"),
        { code: "bad_params" },
      );
    }

    // Stop only when we own a running engine — avoid idle `--stop` hangs (UI 60s timeout).
    if (this.weStarted || probe.running) {
      try {
        await this.haltSidecar();
      } catch {
        // best effort — still remove our install dir below
      }
    }
    this.weStarted = false;

    try {
      await this.providers.removeProvider(HOME_STRATA_PROVIDER_ID);
    } catch {
      // may not exist
    }
    await rm(this.paths.localEngineStrataDir, { recursive: true, force: true });
    await rm(`${this.paths.localEngineStrataDir}.incoming`, {
      recursive: true,
      force: true,
    }).catch(() => undefined);
    if (opts?.deleteModels) {
      await rm(this.paths.localEngineStrataDataDir, { recursive: true, force: true });
    }
    // Wipe cached archives so a later Install re-fetches (Adapt Mesh lifecycle).
    await rm(this.paths.localEngineStrataArchivesDir, {
      recursive: true,
      force: true,
    }).catch(() => undefined);
    // Isolated XDG / STRATA_HOME / TMPDIR tree (engine components).
    await rm(this.paths.localEngineStrataXdgHome, {
      recursive: true,
      force: true,
    }).catch(() => undefined);

    this.config = defaultConfig();
    this.lastError = undefined;
    this.downloadProgress = undefined;
    await this.save();
    this.phase = "disabled";
    this.weStarted = false;
    return { ok: true };
  }

  /**
   * Select which catalog pack is active (switch without re-downloading when installed).
   * Stops a running engine when it is serving a different pack so Start is not blocked.
   */
  async setActiveModel(familyId: string): Promise<{ ok: true }> {
    if (this.jobPromise) {
      throw Object.assign(new Error("strata job already in progress — cancel first"), {
        code: "bad_params",
      });
    }
    const base = getHomeStrataCatalogFamily(familyId);
    if (!base) {
      throw Object.assign(new Error(`unknown strata family ${familyId}`), {
        code: "bad_params",
      });
    }
    const onDiskMap = await this.packsOnDisk();
    const diskState = onDiskMap.get(familyId);
    const hardwareLaunch = this.launchSpecForCatalogId(familyId);
    const installedQuant = await this.resolveInstalledLaunchQuant(familyId);
    const probe = await this.deps.probeModels(HOME_STRATA_BASE, this.config.apiKey);
    if (probe.running && probe.keyAccepted && !this.weStarted) {
      this.weStarted = true;
    }

    this.config.activeFamilyId = familyId;
    this.config.activeLaunchQuant =
      installedQuant ?? this.config.activeLaunchQuant ?? hardwareLaunch.model;
    this.config.activeModelId = familyId;
    this.config.packReady = diskState === "ready";
    this.lastError = undefined;
    await this.save();

    if (probe.running && !this.probeServesActiveFamily(probe)) {
      try {
        await this.haltSidecar();
      } catch {
        // best effort — operator can Start the selected pack next
      }
    }
    await this.deselectStrataProviderRow();
    return { ok: true };
  }

  /** Remove one catalog pack: Home deletes run configs + strata-data (not `strata models remove`). */
  async removeModel(
    familyId: string,
  ): Promise<{ ok: true; removedPaths: number; removedConfigs: number }> {
    const cancelledJob = await this.settleInFlightJob();
    if (cancelledJob) {
      this.lastError = undefined;
      this.progress({
        stage: "model",
        status: "cancelled",
        familyId,
      });
    }
    const base = getHomeStrataCatalogFamily(familyId);
    if (!base) {
      throw Object.assign(new Error(`unknown strata family ${familyId}`), {
        code: "bad_params",
      });
    }

    const probe = await this.deps.probeModels(HOME_STRATA_BASE, this.config.apiKey);
    if (probe.running && probe.keyAccepted && !this.weStarted) {
      this.weStarted = true;
    }
    if (probe.running && !this.weStarted) {
      throw Object.assign(
        new Error("envoyhome.strata_borrowed: refuse pack remove while foreign server holds :18794"),
        { code: "bad_params" },
      );
    }

    if (probe.running && this.weStarted) {
      await this.stopEngineBestEffort();
    }

    const dirs = await this.ensureStrataRuntimeWritable();
    let removed: { removedConfigs: string[]; removedPaths: string[] };
    try {
      removed = await removeStrataCatalogPackFromDisk({
        catalogId: familyId,
        dataDir: this.paths.localEngineStrataDataDir,
        installDir: dirs.strataHome,
        extraDataDirs: [join(dirs.xdgHome, "strata")],
      });
    } catch {
      const probeAfter = await this.deps.probeModels(
        HOME_STRATA_BASE,
        this.config.apiKey,
      );
      if (probeAfter.running && probeAfter.keyAccepted) {
        await killStrataListenerOnPort(HOME_STRATA_PORT);
      }
      this.weStarted = false;
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 800);
        t.unref?.();
      });
      removed = await removeStrataCatalogPackFromDisk({
        catalogId: familyId,
        dataDir: this.paths.localEngineStrataDataDir,
        installDir: dirs.strataHome,
        extraDataDirs: [join(dirs.xdgHome, "strata")],
      });
    }

    this.invalidatePackDiscovery();

    this.config.installedFamilyIds = (this.config.installedFamilyIds ?? []).filter(
      (id) => id !== familyId,
    );
    if (this.config.activeFamilyId === familyId) {
      delete this.config.activeFamilyId;
      delete this.config.activeLaunchQuant;
      delete this.config.activeModelId;
      this.config.packReady = false;
    }
    this.lastError = undefined;
    await this.save();
    this.phase = this.config.packReady ? "installed" : "idle";
    await this.deselectStrataProviderRow();
    return {
      ok: true,
      removedPaths: removed.removedPaths.length,
      removedConfigs: removed.removedConfigs.length,
    };
  }

  async cancelJob(): Promise<{ ok: true }> {
    const familyId = this.config.activeFamilyId;
    this.progress({
      stage: "model",
      status: "cancelled",
      familyId,
    });

    await this.settleInFlightJob();
    this.lastError = undefined;

    // Best-effort stop a half-launched engine (does not delete packs).
    const cliPath = await this.installedCliPath();
    if (cliPath) {
      const probe = await this.deps.probeModels(
        HOME_STRATA_BASE,
        this.config.apiKey,
      );
      if (probe.running && (this.weStarted || probe.keyAccepted)) {
        try {
          await runStrataCli(
            cliPath,
            buildStrataLaunchArgs({
              family: "x",
              dataDir: this.paths.localEngineStrataDataDir,
              apiKey: this.config.apiKey ?? "x",
              stop: true,
            }),
            { timeoutMs: 30_000, env: await this.strataProcessEnv() },
          );
        } catch {
          /* ignore */
        }
        this.weStarted = false;
      }
    }
    this.progress({
      stage: "model",
      status: "cancelled",
      familyId,
    });
    return { ok: true };
  }

  /** Boot restore — never downloads (V-STRATA-4). */
  async restoreOnBoot(): Promise<void> {
    const { shouldRestoreLocalOnLaunch } = await import("./launch-preference.js");
    if (
      !(await shouldRestoreLocalOnLaunch(this.paths, () =>
        this.config.enabled === true ? "local" : "cloud",
      ))
    ) {
      return;
    }
    if (!this.config.enabled || !this.config.packReady || !this.config.activeFamilyId) {
      return;
    }
    const cliPath = await this.installedCliPath();
    if (!cliPath) return;
    try {
      await this.start();
      this.logger?.info("strata restored on boot");
    } catch (err) {
      this.logger?.warn(
        `strata boot restore skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /** Probe + reclaim ownership if our key is accepted (daemon restart). */
  private async reclaimIfOurs(): Promise<void> {
    if (this.weStarted) return;
    const probe = await this.deps.probeModels(HOME_STRATA_BASE, this.config.apiKey);
    if (probe.running && probe.keyAccepted) {
      this.weStarted = true;
    }
  }

  async haltIfWeStarted(): Promise<void> {
    await this.reclaimIfOurs();
    if (!this.weStarted) return;
    try {
      await this.haltSidecar();
    } catch {
      // best effort
    }
  }

  /** Called when switching to llama/Ollama or Disable — stop ours + deselect without deleting packs. */
  async clearAsLocalEngine(): Promise<void> {
    // Abort detached useNow/start so a late success cannot clearOtherLocals / re-register.
    this.jobEpoch += 1;
    this.job?.abort();
    this.config.enabled = false;
    await this.save();
    await writeLaunchPreference(this.paths, "cloud");
    const pending = this.jobPromise;
    await this.haltIfWeStarted();
    if (pending) {
      try {
        await pending;
      } catch {
        // ignore
      }
    }
    try {
      const rec = this.providers.getRecord(HOME_STRATA_PROVIDER_ID);
      if (rec) {
        await this.providers.setProvider({
          id: HOME_STRATA_PROVIDER_ID,
          kind: "local_openai_compat",
          enabled: false,
        });
      }
    } catch {
      // ignore
    }
    this.phase = "disabled";
  }

  private async ensureApiKey(): Promise<string> {
    if (this.config.apiKey && this.config.apiKey.length >= 16) return this.config.apiKey;
    const key = randomBytes(24).toString("hex");
    this.config.apiKey = key;
    await this.save();
    return key;
  }

  /** Fix provider rows left enabled with a catalog id while another pack serves. */
  private async maybeReconcileStrataProviderRow(): Promise<void> {
    if (this.jobPromise) return;
    const row = this.providers.getRecord(HOME_STRATA_PROVIDER_ID);
    if (!row?.enabled || !this.config.activeFamilyId) return;
    const family = getHomeStrataCatalogFamily(this.config.activeFamilyId);
    if (!family) return;
    const catalogModel = family.id?.trim() || family.family?.trim() || undefined;
    try {
      const apiKey = await this.ensureApiKey();
      const probe = await this.deps.probeModels(HOME_STRATA_BASE, apiKey);
      const probed =
        typeof probe.firstModelId === "string" ? probe.firstModelId.trim() : "";
      if (
        !probe.running ||
        !probed ||
        modelMatchesStrataFamily(probed, this.familyMatchShape(family))
      ) {
        return;
      }
      // Download / Use Strata now intentionally shows the target catalog id while
      // the prior pack may still be on :18794 — do not rewrite the card to Qwen.
      if (catalogModel && row.model === catalogModel) {
        return;
      }
      await this.registerProviderRow(apiKey, false);
    } catch {
      /* status poll must not throw */
    }
  }

  /** True when /v1/models is the selected pack (fail closed when unsure). */
  private probeServesActiveFamily(probe: {
    firstModelId?: string;
  }): boolean {
    const family = this.config.activeFamilyId
      ? getHomeStrataCatalogFamily(this.config.activeFamilyId)
      : undefined;
    const probed =
      typeof probe.firstModelId === "string" ? probe.firstModelId.trim() : "";
    if (!family) return true;
    if (!probed) return false;
    return modelMatchesStrataFamily(probed, this.familyMatchShape(family));
  }

  private familyMatchShape(family: {
    id: string;
    family: string;
  }): { family: string; model?: string; id?: string } {
    return {
      id: family.id,
      family: family.family,
      ...(this.config.activeLaunchQuant
        ? { model: this.config.activeLaunchQuant }
        : {}),
    };
  }

  /** Stop must not leave Strata selected while the sidecar is down (V-LLM-13 UX). */
  private async deselectStrataProviderRow(): Promise<void> {
    const provider = this.providers.getRecord(HOME_STRATA_PROVIDER_ID);
    if (!provider?.enabled) return;
    const apiKey = await this.ensureApiKey();
    await this.registerProviderRow(apiKey, false);
  }

  private async registerProviderRow(apiKey: string, enable: boolean): Promise<void> {
    const family = this.config.activeFamilyId
      ? getHomeStrataCatalogFamily(this.config.activeFamilyId)
      : undefined;
    // Catalog baseline from the active pack — never keep a prior pack's served id
    // as the fallback (e.g. qwen3.8-flash-next-q2_0 after switching to Inkling).
    const catalogModel =
      family?.id?.trim() || family?.family?.trim() || undefined;
    let model = catalogModel || this.config.activeModelId?.trim() || "strata";
    let effectiveEnable = enable;
    try {
      const probe = await this.deps.probeModels(HOME_STRATA_BASE, apiKey);
      const probed =
        typeof probe.firstModelId === "string" ? probe.firstModelId.trim() : "";
      if (probed) {
        const matches =
          !family || modelMatchesStrataFamily(probed, this.familyMatchShape(family));
        // Prefer the served id only when it belongs to the active family.
        // A stale /v1/models first entry from a previous pack must not stick.
        if (matches) {
          model = probed;
          this.config.activeModelId = probed;
          await this.save();
        } else if (probe.running) {
          if (enable) {
            // Wrong pack still on :18794 — never wire the catalog slug for chat.
            model = probed;
            effectiveEnable = false;
            this.config.activeModelId = probed;
            await this.save();
          } else if (catalogModel) {
            model = catalogModel;
            this.config.activeModelId = catalogModel;
            await this.save();
          } else {
            model = probed;
            this.config.activeModelId = probed;
            await this.save();
          }
        } else if (catalogModel) {
          model = catalogModel;
        }
      } else if (catalogModel && this.config.activeModelId !== catalogModel) {
        this.config.activeModelId = catalogModel;
        await this.save();
      }
    } catch {
      // fall through to catalog / persisted selection
      if (catalogModel) model = catalogModel;
    }
    const routing =
      this.config.activeFamilyId !== undefined
        ? strataRoutingProfile(this.config.activeFamilyId)
        : { supportsTools: true as const };
    await this.providers.setProvider({
      id: HOME_STRATA_PROVIDER_ID,
      kind: "local_openai_compat",
      label: family ? `Strata · ${family.label}` : "EnvoyHome Local Strata",
      baseUrl: HOME_STRATA_BASE,
      model,
      enabled: effectiveEnable,
      placement: "local",
      supportsTools: routing.supportsTools ?? true,
      ...(routing.paramCountB !== undefined ? { paramCountB: routing.paramCountB } : {}),
      ...(routing.capabilityRank !== undefined
        ? { capabilityRank: routing.capabilityRank }
        : {}),
      ...(routing.contextTokens !== undefined ? { contextTokens: routing.contextTokens } : {}),
      ...(routing.latencyClass !== undefined ? { latencyClass: routing.latencyClass } : {}),
      ...(routing.supportsVision !== undefined
        ? { supportsVision: routing.supportsVision }
        : {}),
    });
    await this.providers.setProviderSecret(HOME_STRATA_PROVIDER_ID, apiKey);
    if (enable && effectiveEnable) {
      await this.markLaunchLocal();
    }
  }
}

/**
 * True when a probed /v1/models id belongs to the curated Strata family.
 * Require the full compact family/id (or a long distinctive slug) — never a
 * short shared token like "flash" / "qwen3" (Hy4↔Qwen / Qwen3.6↔Qwen3.8).
 */
export function modelMatchesStrataFamily(
  modelId: string,
  family: { family: string; model?: string; id?: string },
): boolean {
  const idCompact = modelId.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (!idCompact) return false;
  const candidates = [family.id, family.family, family.model].filter(
    (x): x is string => typeof x === "string" && x.trim().length > 0,
  );
  for (const raw of candidates) {
    const famCompact = raw.toLowerCase().replace(/[^a-z0-9]+/g, "");
    // Distinctive slug only — avoid matching on tiny shared fragments.
    if (famCompact.length < 6) continue;
    if (idCompact.includes(famCompact) || famCompact.includes(idCompact)) return true;
  }
  return false;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Test helper — expose sha for install tests without network. */
export function sha256Buffer(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}
