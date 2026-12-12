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
import type { ProviderStore } from "../providers-store.js";
import { detectHomeLocalHardware } from "./hw.js";
import { detectLocalPlatform } from "./platform.js";
import {
  HOME_STRATA_BASE,
  HOME_STRATA_PORT,
  HOME_STRATA_PROVIDER_ID,
} from "./ports.js";
import {
  getHomeStrataCatalogFamily,
  listHomeStrataCatalogWithFit,
  type HomeStrataCatalogEntry,
} from "./strata-catalog.js";
import {
  resolveStrataCliPath,
  runStrataCli,
  runStrataCliStreaming,
  strataCliVersion,
} from "./strata-cli.js";
import { buildStrataLaunchArgs, parseStrataPlanBytes } from "./strata-launch.js";
import {
  HOME_STRATA_MIN_ARCHIVE_BYTES,
  HOME_STRATA_MIN_FREE_BYTES,
  assertHomeStrataSha256,
  homeStrataControlCdnArchiveName,
  isHomeStrataCdnUrl,
  resolveHomeStrataControlAsset,
  resolveHomeStrataControlDownloadUrls,
  resolveHomeStrataDownloadRegion,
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
  packReady: boolean;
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
  download?: { phase: string; label?: string; fraction?: number };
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
    await execFileAsync("tar", ["-xzf", archivePath, "-C", destDir], { windowsHide: true });
  } else {
    await execFileAsync("tar", ["-xf", archivePath, "-C", destDir], { windowsHide: true });
  }
  // chmod unix binary if present
  const cli = resolveStrataCliPath(destDir);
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
      const res = await fetch(`${endpoint}/models`, {
        headers: { authorization: `Bearer ${params.apiKey}` },
        signal: AbortSignal.timeout(3_000),
      });
      if (res.ok) return;
      if (res.status === 503) {
        const retryAfter = Number(res.headers.get("retry-after") ?? "0");
        lastBusyRetryAfter = Number.isFinite(retryAfter) ? retryAfter : 0;
        await new Promise((r) =>
          setTimeout(r, Math.min(Math.max(lastBusyRetryAfter, 1), 30) * 1000),
        );
      } else {
        await new Promise((r) => setTimeout(r, 1_000));
      }
    } catch {
      await new Promise((r) => setTimeout(r, 1_000));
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
  private weStarted = false;
  private downloadProgress: HomeStrataStatus["download"];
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
      this.config = {
        ...defaultConfig(),
        ...raw,
        packReady: Boolean(raw.packReady),
        enabled: Boolean(raw.enabled),
        downloadRegion:
          raw.downloadRegion === "cn" || raw.downloadRegion === "global"
            ? raw.downloadRegion
            : "auto",
      };
    } catch {
      this.config = defaultConfig();
    }
    const cli = resolveStrataCliPath(this.paths.localEngineStrataDir);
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

  async getCatalog(): Promise<{
    hardwareSummary: string;
    entries: HomeStrataCatalogEntry[];
  }> {
    const hw = detectHomeLocalHardware();
    return {
      hardwareSummary: hw.summary,
      entries: listHomeStrataCatalogWithFit(hw),
    };
  }

  async getStatus(): Promise<HomeStrataStatus> {
    const cliPath = resolveStrataCliPath(this.paths.localEngineStrataDir);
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
      catalog: listHomeStrataCatalogWithFit(hw),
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

  private startDownloadDirPoll(dataDir: string, approxBytes: number, label: string): () => void {
    this.downloadProgress = {
      phase: "downloading-model",
      label,
      fraction: 0,
    };
    let stopped = false;
    const timer = setInterval(() => {
      void (async () => {
        if (stopped || approxBytes <= 0) return;
        const size = await dirSizeBytes(dataDir);
        if (stopped || !this.downloadProgress) return;
        this.downloadProgress = {
          ...this.downloadProgress,
          fraction: Math.min(0.99, size / approxBytes),
        };
        this.progress({
          stage: "model",
          status: "progress",
          fraction: this.downloadProgress.fraction,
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
    const controller = new AbortController();
    this.job = controller;
    this.phase = "installing-cli";
    this.lastError = undefined;
    this.config.enabled = true;
    await this.save();
    this.progress({ stage: "cli", status: "started" });

    this.jobPromise = this.runInstall(controller.signal).finally(() => {
      this.job = null;
      this.jobPromise = null;
    });
    // Detached — return immediately; UI polls status.
    void this.jobPromise;
    return { ok: true };
  }

  private async runInstall(signal: AbortSignal): Promise<void> {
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
          if (signal.aborted) throw new Error("cancelled");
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

      if (signal.aborted) throw new Error("cancelled");
      this.progress({ stage: "cli", status: "extracting" });
      const incoming = `${this.paths.localEngineStrataDir}.incoming`;
      await this.deps.extractArchive(archivePath, incoming, asset.archiveKind);
      const cli = resolveStrataCliPath(incoming);
      if (!cli) {
        throw new Error("envoyhome.strata_extract_failed: strata binary missing");
      }
      await rm(this.paths.localEngineStrataDir, { recursive: true, force: true });
      await rename(incoming, this.paths.localEngineStrataDir);
      const finalCli = resolveStrataCliPath(this.paths.localEngineStrataDir);
      if (!finalCli) {
        throw new Error("envoyhome.strata_extract_failed: strata binary missing after move");
      }
      const ver = await strataCliVersion(finalCli);
      this.config.cliVersion = ver ?? asset.controlVersion;
      this.config.enabled = true;
      await this.save();
      this.phase = "installed";
      this.progress({ stage: "cli", status: "done", cliVersion: this.config.cliVersion });
      this.logger?.info(`strata-control installed ${this.config.cliVersion}`);
    } catch (err) {
      this.phase = "error";
      this.lastError = {
        kind: "install-failed",
        message: err instanceof Error ? err.message.slice(0, 300) : String(err),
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
    const family = getHomeStrataCatalogFamily(familyId);
    if (!family) {
      throw Object.assign(new Error(`unknown strata family ${familyId}`), {
        code: "bad_params",
      });
    }
    const cliPath = resolveStrataCliPath(this.paths.localEngineStrataDir);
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
    this.job = controller;
    this.phase = "downloading-model";
    this.lastError = undefined;
    this.config.activeFamilyId = familyId;
    if (family.model) this.config.activeModelId = family.model;
    else delete this.config.activeModelId;
    await this.save();
    this.progress({ stage: "model", status: "started", familyId });

    this.jobPromise = this.runDownloadModel(
      cliPath,
      family,
      apiKey,
      controller.signal,
    ).finally(() => {
      this.job = null;
      this.jobPromise = null;
    });
    void this.jobPromise;
    return { ok: true };
  }

  private async runDownloadModel(
    cliPath: string,
    family: {
      id: string;
      family: string;
      model?: string;
      label?: string;
      approxBytes: number;
    },
    apiKey: string,
    signal: AbortSignal,
  ): Promise<void> {
    let stopPoll: (() => void) | undefined;
    try {
      await mkdir(this.paths.localEngineStrataDataDir, { recursive: true });
      const planArgs = buildStrataLaunchArgs({
        family: family.family,
        ...(family.model ? { model: family.model } : {}),
        dataDir: this.paths.localEngineStrataDataDir,
        apiKey,
        plan: true,
      });
      const planResult = await runStrataCli(cliPath, planArgs, { timeoutMs: 120_000 });
      if (!planResult.ok) {
        throw new Error(
          planResult.kind === "cli-error"
            ? planResult.message
            : `strata plan failed (${planResult.kind})`,
        );
      }
      const need =
        parseStrataPlanBytes(planResult.data) ??
        Math.round(family.approxBytes * 1.15);
      const free = await this.deps.freeBytes(this.paths.localEngineStrataDataDir);
      if (free !== undefined && free < need) {
        throw new Error(
          `envoyhome.strata_disk_insufficient: need ~${need} bytes free`,
        );
      }

      const launchArgs = buildStrataLaunchArgs({
        family: family.family,
        ...(family.model ? { model: family.model } : {}),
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

      stopPoll = this.startDownloadDirPoll(
        this.paths.localEngineStrataDataDir,
        family.approxBytes,
        `Downloading ${family.label ?? family.family}`,
      );
      this.phase = "downloading-model";
      const streamOpts: Parameters<typeof runStrataCliStreaming>[2] = {
        signal,
        timeoutMs: 6 * 60 * 60 * 1000,
      };
      const cnEnv = this.modelscopeEnv();
      if (cnEnv) streamOpts.env = cnEnv;
      const result = await runStrataCliStreaming(cliPath, launchArgs, streamOpts);
      stopPoll();
      stopPoll = undefined;
      if (!result.ok) {
        throw new Error(
          result.kind === "cli-error"
            ? result.message
            : result.kind === "aborted"
              ? "cancelled"
              : `strata launch failed (${result.kind})`,
        );
      }
      this.phase = "starting";
      this.downloadProgress = { phase: "starting", label: `Starting ${family.label ?? family.family}` };
      this.progress({ stage: "model", status: "starting", familyId: family.id });
      await this.deps.waitForReady({
        baseUrl: HOME_STRATA_BASE,
        apiKey,
        deadlineMs: this.deps.readyDeadlineMs,
        signal,
      });
      this.weStarted = true;
      this.config.packReady = true;
      this.config.enabled = true;
      await this.save();
      await this.registerProviderRow(apiKey, false);
      this.downloadProgress = undefined;
      this.phase = "serving";
      this.progress({ stage: "model", status: "done", familyId: family.id });
    } catch (err) {
      stopPoll?.();
      this.downloadProgress = undefined;
      this.phase = "error";
      this.lastError = {
        kind: "download-failed",
        message: err instanceof Error ? err.message.slice(0, 300) : String(err),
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
    family: { family: string; model?: string; label?: string },
    apiKey: string,
    signal: AbortSignal,
    opts?: { timeoutMs?: number },
  ): Promise<void> {
    const args = buildStrataLaunchArgs({
      family: family.family,
      ...(family.model ? { model: family.model } : {}),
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
    };
    const cnEnv = this.modelscopeEnv();
    if (cnEnv) streamOpts.env = cnEnv;
    const result = await runStrataCliStreaming(cliPath, args, streamOpts);
    if (!result.ok) {
      throw new Error(
        result.kind === "cli-error"
          ? result.message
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
    this.weStarted = true;
    this.phase = "serving";
  }

  async start(): Promise<{ ok: true }> {
    if (this.jobPromise) {
      throw Object.assign(new Error("strata job already in progress"), {
        code: "bad_params",
      });
    }
    const cliPath = resolveStrataCliPath(this.paths.localEngineStrataDir);
    if (!cliPath || !this.config.packReady || !this.config.activeFamilyId) {
      throw Object.assign(new Error("strata pack not ready"), { code: "bad_params" });
    }
    const family = getHomeStrataCatalogFamily(this.config.activeFamilyId);
    if (!family) {
      throw Object.assign(new Error("unknown active family"), { code: "bad_params" });
    }
    const probe = await this.deps.probeModels(HOME_STRATA_BASE, this.config.apiKey);
    if (probe.running && probe.keyAccepted && !this.weStarted) {
      this.weStarted = true;
    }
    if (probe.running && !this.weStarted) {
      throw Object.assign(
        new Error("envoyhome.strata_borrowed: port 18794 already in use"),
        { code: "bad_params" },
      );
    }
    if (probe.running) return { ok: true };

    const apiKey = await this.ensureApiKey();
    const controller = new AbortController();
    this.job = controller;
    this.phase = "starting";
    this.lastError = undefined;
    this.progress({ stage: "engine", status: "started", familyId: family.id });
    this.jobPromise = (async () => {
      try {
        await this.runLaunchAndWait(cliPath, family, apiKey, controller.signal);
        this.progress({ stage: "engine", status: "done", familyId: family.id });
      } catch (err) {
        this.phase = "error";
        this.lastError = {
          kind: "start-failed",
          message: err instanceof Error ? err.message.slice(0, 300) : String(err),
        };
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

  async stop(): Promise<{ ok: true }> {
    const status = await this.getStatus();
    if (status.borrowed) {
      throw Object.assign(
        new Error("envoyhome.strata_borrowed: refuse stop of foreign server"),
        { code: "bad_params" },
      );
    }
    const cliPath = resolveStrataCliPath(this.paths.localEngineStrataDir);
    if (!cliPath) return { ok: true };
    this.phase = "stopping";
    const args = buildStrataLaunchArgs({
      family: "x",
      dataDir: this.paths.localEngineStrataDataDir,
      apiKey: this.config.apiKey ?? "x",
      stop: true,
    });
    await runStrataCli(cliPath, args, { timeoutMs: 60_000 });
    this.weStarted = false;
    this.phase = this.config.packReady ? "installed" : "idle";
    return { ok: true };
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

    if (probe.running) {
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

    // Engine not up — detach start + enable so desktop RPC does not time out.
    // Do NOT clearOtherLocals until launch succeeds (avoid leaving the user with no engine).
    const cliPath = resolveStrataCliPath(this.paths.localEngineStrataDir);
    const family = this.config.activeFamilyId
      ? getHomeStrataCatalogFamily(this.config.activeFamilyId)
      : undefined;
    if (!cliPath || !family) {
      throw Object.assign(new Error("strata pack not ready"), { code: "bad_params" });
    }
    const controller = new AbortController();
    this.job = controller;
    this.phase = "starting";
    this.lastError = undefined;
    this.config.enabled = true;
    await this.save();
    this.progress({ stage: "use-now", status: "started", familyId: family.id });
    this.jobPromise = (async () => {
      try {
        await this.runLaunchAndWait(cliPath, family, apiKey, controller.signal);
        if (controller.signal.aborted || !this.config.enabled) {
          // Switched away (clearAsLocalEngine) mid-launch — do not undo their choice.
          try {
            await this.stop();
          } catch {
            // best effort
          }
          this.progress({ stage: "use-now", status: "failed", error: "cancelled" });
          return;
        }
        if (this.deps.clearOtherLocals) {
          await this.deps.clearOtherLocals();
        }
        await this.registerProviderRow(apiKey, true);
        this.progress({ stage: "use-now", status: "done", familyId: family.id });
      } catch (err) {
        this.phase = "error";
        this.lastError = {
          kind: "start-failed",
          message: err instanceof Error ? err.message.slice(0, 300) : String(err),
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
    try {
      await this.stop();
    } catch {
      // ignore borrowed / already stopped
    }
    try {
      await this.providers.removeProvider(HOME_STRATA_PROVIDER_ID);
    } catch {
      // may not exist
    }
    await rm(this.paths.localEngineStrataDir, { recursive: true, force: true });
    if (opts?.deleteModels) {
      await rm(this.paths.localEngineStrataDataDir, { recursive: true, force: true });
    }
    this.config = defaultConfig();
    await this.save();
    this.phase = "disabled";
    this.weStarted = false;
    return { ok: true };
  }

  async cancelJob(): Promise<{ ok: true }> {
    this.job?.abort();
    this.downloadProgress = undefined;
    return { ok: true };
  }

  /** Boot restore — never downloads (V-STRATA-4). */
  async restoreOnBoot(): Promise<void> {
    if (!this.config.enabled || !this.config.packReady || !this.config.activeFamilyId) {
      return;
    }
    const cliPath = resolveStrataCliPath(this.paths.localEngineStrataDir);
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
      await this.stop();
    } catch {
      // best effort
    }
  }

  /** Called when switching to llama/Ollama or Disable — stop ours + deselect without deleting packs. */
  async clearAsLocalEngine(): Promise<void> {
    // Abort detached useNow/start so a late success cannot clearOtherLocals / re-register.
    this.job?.abort();
    this.config.enabled = false;
    await this.save();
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

  private async registerProviderRow(apiKey: string, enable: boolean): Promise<void> {
    const family = this.config.activeFamilyId
      ? getHomeStrataCatalogFamily(this.config.activeFamilyId)
      : undefined;
    // Prefer the id the engine actually serves (Mesh Use-now); catalog is fallback.
    let model =
      this.config.activeModelId?.trim() ||
      family?.model ||
      family?.family ||
      "strata";
    try {
      const probe = await this.deps.probeModels(HOME_STRATA_BASE, apiKey);
      if (probe.firstModelId) {
        model = probe.firstModelId;
        this.config.activeModelId = probe.firstModelId;
        await this.save();
      }
    } catch {
      // fall through to catalog / persisted selection
    }
    await this.providers.setProvider({
      id: HOME_STRATA_PROVIDER_ID,
      kind: "local_openai_compat",
      label: family ? `Strata · ${family.label}` : "EnvoyHome Local Strata",
      baseUrl: HOME_STRATA_BASE,
      model,
      enabled: enable,
      placement: "local",
      supportsTools: true,
    });
    await this.providers.setProviderSecret(HOME_STRATA_PROVIDER_ID, apiKey);
  }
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
