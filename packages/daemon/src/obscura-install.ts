/**
 * Managed Obscura download + install (Design §9.5f Stage D).
 * Silent first-boot once when missing; desktop may also ship a bundled binary.
 * Never stealth. Chromium remains Owner-opt-in separately.
 */

import {
  existsSync,
  readdirSync,
  renameSync,
  rmSync,
  constants as fsConstants,
} from "node:fs";
import {
  access,
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, isAbsolute, resolve as resolvePath } from "node:path";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import type { HomePaths } from "./home-paths.js";
import { safeJoin } from "./fs-jail.js";
import {
  OBSCURA_CATALOG_VERSION,
  OBSCURA_WHY_TEXT,
  obscuraCatalogEntryForHost,
  obscuraDownloadMaxBytes,
  type ObscuraCatalogEntry,
} from "./obscura-catalog.js";
import { downloadObscuraArchive } from "./obscura-download.js";

export type ObscuraManagedRuntimeStatus =
  | "ready"
  | "missing"
  | "downloading"
  | "failed";

export interface ObscuraInstallPersisted {
  catalogVersion: string;
  status: "idle" | "ready" | "failed" | "declined";
  autoEnabled: boolean;
  declined: boolean;
  attemptedSilent: boolean;
  managedBinaryRelPath?: string;
  lastError?: string;
  updatedAt: string;
}

export interface ObscuraInstallStatus {
  obscuraRuntime: ObscuraManagedRuntimeStatus;
  obscuraInstallHint: string;
  whyText: string;
  autoInstall: {
    attempted: boolean;
    declined: boolean;
    enabled: boolean;
  };
  lastError?: string;
  approxBytes?: number;
  managedPath?: string;
}

type ExtractFn = (input: {
  archivePath: string;
  runtimeDir: string;
  entry: ObscuraCatalogEntry;
}) => Promise<{ binaryRelPath: string }>;

type DownloadFn = (input: {
  url: string;
  destPath: string;
  signal: AbortSignal;
  onProgress: (received: number, total?: number) => void;
  maxBytes: number;
  expectedSha256: string;
}) => Promise<void>;

let testExtract: ExtractFn | null = null;
let testDownload: DownloadFn | null = null;
let testCatalogEntry: ObscuraCatalogEntry | null = null;

export function __setObscuraInstallHooksForTests(hooks: {
  extract?: ExtractFn | null;
  download?: DownloadFn | null;
  catalogEntry?: ObscuraCatalogEntry | null;
}): void {
  testExtract = hooks.extract === undefined ? testExtract : hooks.extract;
  testDownload = hooks.download === undefined ? testDownload : hooks.download;
  testCatalogEntry =
    hooks.catalogEntry === undefined ? testCatalogEntry : hooks.catalogEntry;
}

export function __resetObscuraInstallForTests(): void {
  testExtract = null;
  testDownload = null;
  testCatalogEntry = null;
  activeService?.resetForTests();
}

let activeService: ObscuraInstallService | null = null;

export function getObscuraInstallService(): ObscuraInstallService | null {
  return activeService;
}

function isAutoEnvEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.ENVOYHOME_OBSCURA_AUTO ?? "1").trim().toLowerCase();
  return v !== "0" && v !== "false" && v !== "off" && v !== "no";
}

export function resolveManagedObscuraPath(
  runtimeDir: string,
  binaryRelPath: string,
): string {
  const rel = binaryRelPath.replace(/\\/g, "/").trim();
  if (
    !rel ||
    isAbsolute(rel) ||
    rel.includes("\0") ||
    rel.split("/").some((s) => s === "..") ||
    /^[A-Za-z]:/.test(rel)
  ) {
    throw new Error(
      "envoyhome.obscura_bad_path: managed binaryRelPath escapes runtime jail",
    );
  }
  return safeJoin(runtimeDir, rel);
}

async function sha256File(path: string): Promise<string> {
  const { createReadStream } = await import("node:fs");
  const hash = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(path);
    stream.on("data", (c: string | Buffer) => {
      hash.update(typeof c === "string" ? Buffer.from(c) : c);
    });
    stream.on("error", reject);
    stream.on("end", () => resolve());
  });
  return hash.digest("hex");
}

async function defaultDownload(input: {
  url: string;
  destPath: string;
  signal: AbortSignal;
  onProgress: (received: number, total?: number) => void;
  maxBytes: number;
  expectedSha256: string;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  await downloadObscuraArchive(input);
}

function runCmd(cmd: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: "ignore" });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`envoyhome.obscura_extract_failed: ${cmd} exited ${code}`));
    });
  });
}

function findNamedFileSync(rootDir: string, name: string, maxDepth = 4): string | null {
  const queue: Array<[string, number]> = [[rootDir, 0]];
  while (queue.length) {
    const next = queue.shift();
    if (!next) break;
    const [dir, depth] = next;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = join(dir, ent.name);
      if (ent.isFile() && ent.name === name) return full;
      if (ent.isDirectory() && depth < maxDepth && ent.name !== "." && ent.name !== "..") {
        queue.push([full, depth + 1]);
      }
    }
  }
  return null;
}

/** Flatten nested archive layouts so CLI (+ worker/DLL) sit at runtimeDir root. */
export function promoteObscuraLayoutSync(
  runtimeDir: string,
  binaryRelPath: string,
): string | null {
  const dest = join(runtimeDir, binaryRelPath);
  if (existsSync(dest)) return dest;
  const found = findNamedFileSync(runtimeDir, basename(binaryRelPath));
  if (!found) return null;
  const srcDir = dirname(found);
  if (resolvePath(srcDir) === resolvePath(runtimeDir)) return found;
  for (const name of readdirSync(srcDir)) {
    if (
      name === binaryRelPath ||
      name === basename(binaryRelPath) ||
      /^obscura-worker(\.exe)?$/i.test(name) ||
      /\.dll$/i.test(name)
    ) {
      const from = join(srcDir, name);
      const to = join(
        runtimeDir,
        name === basename(binaryRelPath) ? binaryRelPath : name,
      );
      if (resolvePath(from) === resolvePath(to)) continue;
      if (existsSync(to)) rmSync(to, { force: true });
      renameSync(from, to);
    }
  }
  return existsSync(dest) ? dest : null;
}

async function defaultExtract(input: {
  archivePath: string;
  runtimeDir: string;
  entry: ObscuraCatalogEntry;
}): Promise<{ binaryRelPath: string }> {
  await rm(input.runtimeDir, { recursive: true, force: true });
  await mkdir(input.runtimeDir, { recursive: true });
  if (input.entry.kind === "tar.gz") {
    await runCmd("tar", ["-xzf", input.archivePath, "-C", input.runtimeDir], input.runtimeDir);
  } else {
    // Windows 10+ tar handles zip; macOS/Linux also fine for zip via tar.
    await runCmd("tar", ["-xf", input.archivePath, "-C", input.runtimeDir], input.runtimeDir);
  }
  const promoted = promoteObscuraLayoutSync(
    input.runtimeDir,
    input.entry.binaryRelPath,
  );
  const abs = resolveManagedObscuraPath(input.runtimeDir, input.entry.binaryRelPath);
  if (!promoted || !existsSync(abs)) {
    throw new Error(
      `envoyhome.obscura_extract_failed: missing ${input.entry.binaryRelPath} after extract`,
    );
  }
  if (process.platform !== "win32") {
    await chmod(abs, 0o755).catch(() => undefined);
    const worker = join(input.runtimeDir, "obscura-worker");
    if (existsSync(worker)) {
      await chmod(worker, 0o755).catch(() => undefined);
    }
  }
  return { binaryRelPath: input.entry.binaryRelPath };
}

export class ObscuraInstallService {
  private persisted: ObscuraInstallPersisted;
  private controller: AbortController | null = null;
  private running: Promise<void> | null = null;
  private starting = false;
  /** Set by `cancelInstall` (daemon shutdown): no new download may start. */
  private stopped = false;
  private liveStatus: ObscuraManagedRuntimeStatus | null = null;
  /** Bundle / env / PATH binary from `resolveObscuraBinary` — not managed stateDir. */
  private resolvedBinary: string | null = null;

  constructor(
    private readonly paths: HomePaths,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {
    this.persisted = {
      catalogVersion: OBSCURA_CATALOG_VERSION,
      status: "idle",
      autoEnabled: true,
      declined: false,
      attemptedSilent: false,
      updatedAt: new Date().toISOString(),
    };
    activeService = this;
  }

  resetForTests(): void {
    this.controller?.abort();
    this.controller = null;
    this.running = null;
    this.starting = false;
    this.stopped = false;
    this.liveStatus = null;
    this.resolvedBinary = null;
  }

  /** Daemon boot / probe: Obscura already on disk — skip managed download. */
  setResolvedBinary(absPath: string | null): void {
    this.resolvedBinary = absPath?.trim() ? absPath.trim() : null;
  }

  private hasUsableObscura(): boolean {
    this.refreshResolvedBinaryFromEnv();
    return Boolean(this.managedBinaryPath() || this.resolvedBinary);
  }

  /** Re-check bundle/env paths (clears resolved if file removed since boot). */
  private refreshResolvedBinaryFromEnv(): void {
    const envPath = this.env.ENVOYHOME_OBSCURA?.trim();
    if (envPath) {
      if (existsSync(envPath)) {
        this.resolvedBinary = envPath;
        return;
      }
      if (this.resolvedBinary === envPath) this.resolvedBinary = null;
      return;
    }
    const bundle = this.env.ENVOYHOME_OBSCURA_BUNDLE?.trim();
    if (bundle) {
      if (existsSync(bundle)) {
        this.resolvedBinary = bundle;
        return;
      }
      if (this.resolvedBinary === bundle) this.resolvedBinary = null;
    }
  }

  /**
   * Daemon shutdown: abort an in-flight silent first-boot download so `stop()`
   * releases its sockets. Without this the process (and any test that boots a
   * daemon) stays alive on the open fetch after every test has finished.
   */
  async cancelInstall(): Promise<void> {
    this.stopped = true;
    this.controller?.abort();
    if (this.running) await this.running.catch(() => undefined);
    this.running = null;
  }

  /** Owner UI — abort in-flight download without marking the service stopped. */
  async cancelUserInstall(): Promise<ObscuraInstallStatus> {
    this.controller?.abort();
    if (this.running) await this.running.catch(() => undefined);
    this.running = null;
    this.controller = null;
    this.starting = false;
    this.liveStatus = null;
    if (this.persisted.status !== "ready") {
      this.persisted.status = "idle";
      delete this.persisted.lastError;
      await this.save();
    }
    return this.getStatus();
  }

  async setPreference(input: {
    auto?: boolean;
    declined?: boolean;
  }): Promise<ObscuraInstallStatus> {
    if (typeof input.auto === "boolean") this.persisted.autoEnabled = input.auto;
    if (typeof input.declined === "boolean") {
      this.persisted.declined = input.declined;
      if (input.declined) {
        this.controller?.abort();
        if (this.persisted.status !== "ready") {
          this.persisted.status = "declined";
        }
      }
    }
    await this.save();
    return this.getStatus();
  }

  async load(): Promise<void> {
    try {
      const raw = await readFile(this.paths.obscuraInstallJson, "utf8");
      const parsed = JSON.parse(raw) as Partial<ObscuraInstallPersisted>;
      this.persisted = {
        catalogVersion: parsed.catalogVersion ?? OBSCURA_CATALOG_VERSION,
        status: parsed.status ?? "idle",
        autoEnabled: parsed.autoEnabled !== false,
        declined: parsed.declined === true,
        attemptedSilent: parsed.attemptedSilent === true,
        updatedAt: parsed.updatedAt ?? new Date().toISOString(),
        ...(parsed.managedBinaryRelPath
          ? { managedBinaryRelPath: parsed.managedBinaryRelPath }
          : {}),
        ...(parsed.lastError ? { lastError: parsed.lastError } : {}),
      };
    } catch {
      /* fresh */
    }
  }

  private async save(): Promise<void> {
    await mkdir(this.paths.obscuraDir, { recursive: true });
    this.persisted.updatedAt = new Date().toISOString();
    await writeFile(
      this.paths.obscuraInstallJson,
      `${JSON.stringify(this.persisted, null, 2)}\n`,
      "utf8",
    );
  }

  managedBinaryPath(): string | null {
    const rel = this.persisted.managedBinaryRelPath;
    if (!rel || this.persisted.status !== "ready") return null;
    try {
      const abs = resolveManagedObscuraPath(this.paths.obscuraRuntimeDir, rel);
      return existsSync(abs) ? abs : null;
    } catch {
      return null;
    }
  }

  catalogEntry(): ObscuraCatalogEntry | null {
    return testCatalogEntry ?? obscuraCatalogEntryForHost();
  }

  autoEnabled(): boolean {
    return this.persisted.autoEnabled && isAutoEnvEnabled(this.env);
  }

  installHint(): string {
    if (this.hasUsableObscura() && this.liveStatus !== "downloading") {
      return "Obscura is already available on this home computer (installer bundle or ENVOYHOME_OBSCURA). No download needed.";
    }
    const entry = this.catalogEntry();
    if (this.liveStatus === "downloading" || this.persisted.status === "idle") {
      return "Obscura installs automatically on first boot (~70 MB, local). Set ENVOYHOME_OBSCURA_AUTO=0 to disable.";
    }
    if (this.persisted.status === "failed") {
      return entry
        ? `Obscura auto-install failed — retry by clearing state or download ${entry.fileName} from GitHub releases and set ENVOYHOME_OBSCURA`
        : "Obscura auto-install failed — set ENVOYHOME_OBSCURA to a local binary";
    }
    return "Obscura is packaged with the desktop app, or installs automatically on first boot (ENVOYHOME_OBSCURA_AUTO=0 to disable)";
  }

  /**
   * Silent first-boot: one attempt when missing, auto on, not declined.
   * Skipped when a bundled/env binary is already usable (caller checks resolve).
   */
  async maybeAutoInstall(opts?: { alreadyReady?: boolean }): Promise<void> {
    if (this.stopped) return;
    if (opts?.alreadyReady) return;
    if (!this.autoEnabled() || this.persisted.declined) return;
    if (this.running || this.starting) return;
    const managed = this.managedBinaryPath();
    if (managed) {
      this.persisted.status = "ready";
      await this.save();
      return;
    }
    if (this.persisted.attemptedSilent && this.persisted.status === "failed") {
      return;
    }
    if (
      this.persisted.attemptedSilent &&
      this.persisted.catalogVersion === OBSCURA_CATALOG_VERSION &&
      this.persisted.status !== "idle"
    ) {
      return;
    }
    this.persisted.attemptedSilent = true;
    await this.save();
    // Caller (daemon boot) void's maybeAutoInstall — await here so one attempt finishes.
    await this.startInstall({ silent: true });
  }

  async startInstall(_opts?: { silent?: boolean }): Promise<ObscuraInstallStatus> {
    // A download that would begin after shutdown must never open a socket.
    if (this.stopped) return this.getStatus();
    if (this.running || this.starting) return this.getStatus();
    if (this.hasUsableObscura()) {
      return this.getStatus();
    }
    const { resolveObscuraBinary } = await import("./web-extract-obscura.js");
    const onDisk = await resolveObscuraBinary().catch(() => null);
    if (onDisk) {
      this.setResolvedBinary(onDisk);
      return this.getStatus();
    }
    if (this.persisted.status === "failed" || this.persisted.status === "declined") {
      this.persisted.status = "idle";
      delete this.persisted.lastError;
    }
    this.starting = true;
    try {
      const entry = this.catalogEntry();
      if (!entry) {
        this.persisted.status = "failed";
        this.persisted.lastError =
          "envoyhome.obscura_unsupported_platform: no managed artifact for this OS/arch";
        await this.save();
        this.starting = false;
        return this.getStatus();
      }

      this.controller = new AbortController();
      this.liveStatus = "downloading";
      delete this.persisted.lastError;
      await this.save();

      const run = async (): Promise<void> => {
        try {
          await mkdir(this.paths.obscuraDownloadsDir, { recursive: true });
          await mkdir(this.paths.obscuraRuntimeDir, { recursive: true });
          const dest = join(this.paths.obscuraDownloadsDir, entry.fileName);
          const download = testDownload ?? defaultDownload;
          const maxBytes = obscuraDownloadMaxBytes(entry.approxBytes);
          const archiveOverride = this.env.ENVOYHOME_OBSCURA_ARCHIVE?.trim();
          let archivePath = dest;
          if (archiveOverride && existsSync(archiveOverride)) {
            const digest = await sha256File(archiveOverride);
            if (digest !== entry.sha256.toLowerCase()) {
              throw new Error(
                `envoyhome.obscura_hash_mismatch: expected ${entry.sha256}, got ${digest}`,
              );
            }
            const { stat } = await import("node:fs/promises");
            const st = await stat(archiveOverride);
            if (st.size > maxBytes) {
              throw new Error(
                `envoyhome.obscura_download_failed: archive exceeds size cap ${maxBytes}`,
              );
            }
            archivePath = archiveOverride;
          } else {
            await download({
              url: entry.url,
              destPath: dest,
              signal: this.controller!.signal,
              maxBytes,
              expectedSha256: entry.sha256,
              onProgress: () => {
                /* progress optional for Obscura */
              },
            });
          }
          const extract = testExtract ?? defaultExtract;
          const { binaryRelPath } = await extract({
            archivePath,
            runtimeDir: this.paths.obscuraRuntimeDir,
            entry,
          });
          const abs = resolveManagedObscuraPath(
            this.paths.obscuraRuntimeDir,
            binaryRelPath,
          );
          await access(abs, fsConstants.F_OK);
          this.persisted.status = "ready";
          this.persisted.managedBinaryRelPath = binaryRelPath;
          this.persisted.catalogVersion = entry.version;
          delete this.persisted.lastError;
          this.liveStatus = null;
          await this.save();
        } catch (err) {
          if (this.controller?.signal.aborted) {
            // A shutdown/cancel is not a failure: leave it retryable so the next
            // boot resumes instead of the "no silent retry storm" guard skipping.
            this.persisted.status = "idle";
            delete this.persisted.lastError;
            this.liveStatus = null;
            await this.save();
            return;
          }
          this.persisted.status = "failed";
          this.persisted.lastError =
            err instanceof Error ? err.message : String(err);
          this.liveStatus = null;
          await this.save();
        } finally {
          this.running = null;
          this.controller = null;
          this.starting = false;
        }
      };

      this.running = run();
      this.starting = false;
      await this.running;
      return this.getStatus();
    } catch (err) {
      this.starting = false;
      this.persisted.status = "failed";
      this.persisted.lastError = err instanceof Error ? err.message : String(err);
      await this.save();
      return this.getStatus();
    }
  }

  getStatus(): ObscuraInstallStatus {
    this.refreshResolvedBinaryFromEnv();
    const managed = this.managedBinaryPath();
    let obscuraRuntime: ObscuraManagedRuntimeStatus = "missing";
    if (this.liveStatus === "downloading") obscuraRuntime = "downloading";
    else if (managed || this.resolvedBinary) obscuraRuntime = "ready";
    else if (this.persisted.status === "failed") obscuraRuntime = "failed";

    const entry = this.catalogEntry();
    return {
      obscuraRuntime,
      obscuraInstallHint: this.installHint(),
      whyText: OBSCURA_WHY_TEXT,
      autoInstall: {
        attempted: this.persisted.attemptedSilent,
        declined: this.persisted.declined,
        enabled: this.autoEnabled(),
      },
      ...(this.persisted.lastError ? { lastError: this.persisted.lastError } : {}),
      ...(entry ? { approxBytes: entry.approxBytes } : {}),
      ...(managed ? { managedPath: managed } : {}),
    };
  }
}
