/**
 * Browser runtime OTA — Owner-driven harness+Oasis overlay (design_doc/agreed/Browser-Runtime-OTA.md).
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";

import type { HomePaths } from "./home-paths.js";
import { type OasisRuntimeStatus, probeOasisRuntimeViaHarness } from "./harness-oasis-bridge.js";
import { applyHarnessRuntimeOverlay } from "./harness-runtime-overlay.js";

export const RUNTIME_DIR = "browser-runtime";
export const ACTIVE_FILE = "active.json";
export const ACTIVE_PACK_DIR = "active/pack";
export const PREVIOUS_DIR = "previous";

const CHANNEL_ID = "envoy-harness-runtime";
const MANIFEST_SCHEMA_VERSION = 1;
const SUPPORTED_RUNTIME_API_VERSION = 1;
const FULL_COMMIT = /^[0-9a-f]{40}$/;

export type BrowserRuntimeActiveRecord = {
  harnessCommit: string;
  harnessVersion?: string;
  runtimeApiVersion: number;
  appliedAt: string;
  /** Absolute path to extracted pack root (installer layout). */
  packRoot: string;
  previousCommit?: string;
};

export type BrowserRuntimeStatus = {
  bundledCommit: string | null;
  active: BrowserRuntimeActiveRecord | null;
  updateAvailable: boolean;
  latestCommit: string | null;
  latestHarnessVersion: string | null;
  checkError: string | null;
  minEnvoyHomeOk: boolean;
  appVersion: string;
};

type RuntimeManifest = {
  schemaVersion: number;
  channelId: string;
  harnessCommit: string;
  harnessVersion?: string;
  runtimeApiVersion: number;
  minEnvoyHome: string;
  artifacts: Array<{
    platform: string;
    arch: string;
    fileName: string;
    sha256: string;
    sizeBytes: number;
    url?: string;
  }>;
};

function runtimeBase(stateDir: string): string {
  return join(stateDir, RUNTIME_DIR);
}

function mapPlatform(): { platform: string; arch: string } {
  const platform = process.platform === "darwin" ? "darwin" : process.platform;
  let arch = process.arch;
  if (arch === "x64") arch = "x64";
  return { platform, arch };
}

function semverGte(current: string, minimum: string): boolean {
  const parse = (s: string) => s.trim().split(/[.-]/).map((p) => parseInt(p, 10) || 0);
  const a = parse(current);
  const b = parse(minimum);
  const len = Math.max(a.length, b.length, 3);
  for (let i = 0; i < len; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return true;
}

export function readBundledHarnessCommit(bundleDir: string | undefined): string | null {
  if (!bundleDir) return null;
  const info = join(bundleDir, "harness-oasis-build-info.json");
  if (!existsSync(info)) return null;
  try {
    const raw = JSON.parse(readFileSync(info, "utf8")) as { harness?: { commit?: string } };
    const c = raw.harness?.commit;
    return typeof c === "string" && /^[0-9a-f]{40}$/.test(c) ? c : null;
  } catch {
    return null;
  }
}

export function readActiveRuntime(stateDir: string): BrowserRuntimeActiveRecord | null {
  const file = join(runtimeBase(stateDir), ACTIVE_FILE);
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as BrowserRuntimeActiveRecord;
    if (!raw?.packRoot || !FULL_COMMIT.test(raw.harnessCommit ?? "")) return null;
    if (!existsSync(join(raw.packRoot, "package.json"))) return null;
    const inner = join(raw.packRoot, "manifest.json");
    if (existsSync(inner)) {
      const m = JSON.parse(readFileSync(inner, "utf8")) as { platform?: string; arch?: string };
      const wantPlatform = process.platform === "darwin" ? "darwin" : process.platform;
      if (m.platform && m.platform !== wantPlatform) return null;
      if (m.arch && m.arch !== process.arch) return null;
    }
    return raw;
  } catch {
    return null;
  }
}

/** Call early in daemon boot — sets ENVOYHOME_BROWSER_RUNTIME_DIR when active pack exists. */
export function applyActiveRuntimeEnv(
  stateDir: string,
  bundleDir?: string,
): BrowserRuntimeActiveRecord | null {
  const base = runtimeBase(stateDir);
  const activeFile = join(base, ACTIVE_FILE);
  const active = readActiveRuntime(stateDir);
  if (!active) {
    if (existsSync(activeFile)) {
      rmSync(activeFile, { force: true });
      rmSync(join(base, ACTIVE_PACK_DIR), { recursive: true, force: true });
    }
    return null;
  }
  const oasisPkg = join(active.packRoot, "package.json");
  if (!existsSync(oasisPkg)) return null;
  process.env.ENVOYHOME_BROWSER_RUNTIME_DIR = active.packRoot;
  const bundle = (bundleDir ?? process.env.ENVOYHOME_DAEMON_BUNDLE_DIR ?? "").trim();
  // Packaged harness lives in main.mjs on Windows; disk overlay is opt-in until CI proves it.
  const overlayAllowed =
    process.env.ENVOYHOME_RUNTIME_OVERLAY === "1" ||
    (process.platform !== "win32" && process.env.ENVOYHOME_RUNTIME_OVERLAY !== "0");
  if (bundle && overlayAllowed) {
    try {
      applyHarnessRuntimeOverlay(bundle, active.packRoot);
    } catch (err) {
      delete process.env.ENVOYHOME_BROWSER_RUNTIME_DIR;
      crashLogOverlay(
        `browser-runtime overlay failed (using bundled runtime): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return null;
    }
  }
  return active;
}

function crashLogOverlay(line: string): void {
  try {
    process.stderr.write(`${line}\n`);
  } catch {
    /* ignore */
  }
}

export function manifestUrlFromEnv(): string {
  const override = (process.env.ENVOYHOME_RUNTIME_OTA_URL ?? "").trim();
  if (override) return override;
  return "https://github.com/allenpeng0705/envoy-harness/releases/latest/download/manifest.json";
}

export function otaChecksEnabled(): boolean {
  return process.env.ENVOYHOME_RUNTIME_OTA !== "0";
}

function validateReleaseManifest(body: RuntimeManifest): void {
  const m = body as RuntimeManifest & {
    schemaVersion?: number;
    channelId?: string;
  };
  if (m.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    throw new Error(`unsupported schemaVersion ${String(m.schemaVersion)}`);
  }
  if (m.channelId !== CHANNEL_ID) {
    throw new Error(`unexpected channelId ${String(m.channelId)}`);
  }
  if (typeof m.runtimeApiVersion !== "number" || m.runtimeApiVersion < 1) {
    throw new Error("invalid runtimeApiVersion");
  }
  if (m.runtimeApiVersion > SUPPORTED_RUNTIME_API_VERSION) {
    throw new Error(`unsupported runtimeApiVersion ${m.runtimeApiVersion}`);
  }
  if (!FULL_COMMIT.test(m.harnessCommit ?? "")) {
    throw new Error("invalid harnessCommit");
  }
  if (!Array.isArray(m.artifacts) || m.artifacts.length === 0) {
    throw new Error("artifacts required");
  }
  for (const a of m.artifacts) {
    if (!/^[0-9a-f]{64}$/.test(a.sha256)) throw new Error("artifact sha256 required");
  }
}

async function fetchManifestWith(
  fetchImpl: typeof fetch,
  url: string,
): Promise<RuntimeManifest> {
  const res = await fetchImpl(url, { redirect: "follow", headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`manifest HTTP ${res.status}`);
  const body = (await res.json()) as RuntimeManifest;
  validateReleaseManifest(body);
  return body;
}

function verifyPackManifest(packRoot: string, expectedCommit: string): void {
  const file = join(packRoot, "manifest.json");
  if (!existsSync(file)) return;
  const inner = JSON.parse(readFileSync(file, "utf8")) as { harnessCommit?: string };
  if (inner.harnessCommit !== expectedCommit) {
    throw new Error("pack manifest harnessCommit mismatch");
  }
}

function pickArtifact(manifest: RuntimeManifest) {
  const { platform, arch } = mapPlatform();
  const hit = manifest.artifacts.find((a) => a.platform === platform && a.arch === arch);
  if (!hit) throw new Error(`no artifact for ${platform}-${arch}`);
  return hit;
}

function releaseAssetUrl(manifest: RuntimeManifest, fileName: string): string {
  const art = manifest.artifacts.find((a) => a.fileName === fileName);
  if (art?.url) return art.url;
  const tagUrl = manifestUrlFromEnv().replace(/\/manifest\.json$/, "");
  const base = tagUrl.includes("/releases/latest/download")
    ? "https://github.com/allenpeng0705/envoy-harness/releases/latest/download"
    : tagUrl;
  return `${base}/${fileName}`;
}

async function downloadFileWith(
  fetchImpl: typeof fetch,
  url: string,
  dest: string,
  maxBytes: number,
): Promise<void> {
  const res = await fetchImpl(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`download HTTP ${res.status}`);
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new Error("artifact too large");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new Error("artifact too large");
  await mkdir(join(dest, ".."), { recursive: true });
  await writeFile(dest, buf);
}

function verifySha256(path: string, expected: string): void {
  const data = readFileSync(path);
  const hash = createHash("sha256").update(data).digest("hex");
  if (hash !== expected.toLowerCase()) throw new Error("sha256 mismatch");
}

async function extractArchive(archivePath: string, destDir: string): Promise<void> {
  await mkdir(destDir, { recursive: true });
  let tarPath = archivePath;
  let tempTar: string | undefined;
  if (archivePath.endsWith(".tar.zst")) {
    tempTar = join(dirname(archivePath), `.${Date.now()}.extract.tar`);
    const z = spawnSync("zstd", ["-dq", archivePath, "-o", tempTar], { encoding: "utf8" });
    if (z.status !== 0) {
      throw new Error(z.stderr?.trim() || "zstd decompress failed (install zstd for .tar.zst packs)");
    }
    tarPath = tempTar;
  }
  try {
    const args =
      tarPath.endsWith(".tar.gz") || tarPath.endsWith(".tgz")
        ? ["-xzf", tarPath, "-C", destDir]
        : tarPath.endsWith(".tar")
          ? ["-xf", tarPath, "-C", destDir]
          : null;
    if (!args) throw new Error("unsupported archive (use .tar, .tar.gz, or .tar.zst)");
    const res = spawnSync("tar", args, { encoding: "utf8" });
    if (res.status !== 0) {
      throw new Error(res.stderr?.trim() || "tar extract failed");
    }
  } finally {
    if (tempTar) await rm(tempTar, { force: true });
  }
}

export type BrowserRuntimeOtaOptions = {
  /** Test hook — skip real Oasis probe when applying. */
  probe?: () => Promise<OasisRuntimeStatus>;
  /** Test hook — mock manifest/download. */
  fetch?: typeof fetch;
};

export class BrowserRuntimeOtaService {
  constructor(
    private readonly paths: HomePaths,
    private readonly appVersion: string,
    private readonly bundleDir: string | undefined,
    private readonly options?: BrowserRuntimeOtaOptions,
  ) {}

  private fetchImpl(): typeof fetch {
    return this.options?.fetch ?? globalThis.fetch;
  }

  private async probeRuntime(): Promise<OasisRuntimeStatus> {
    if (this.options?.probe) return this.options.probe();
    return probeOasisRuntimeViaHarness();
  }

  private fetchManifest(url: string): Promise<RuntimeManifest> {
    return fetchManifestWith(this.fetchImpl(), url);
  }

  private downloadFile(url: string, dest: string, maxBytes: number): Promise<void> {
    return downloadFileWith(this.fetchImpl(), url, dest, maxBytes);
  }

  async getStatus(): Promise<BrowserRuntimeStatus> {
    const bundledCommit = readBundledHarnessCommit(this.bundleDir);
    const active = readActiveRuntime(this.paths.stateDir);
    const activeCommit = active?.harnessCommit ?? bundledCommit ?? "";
    let latestCommit: string | null = null;
    let latestHarnessVersion: string | null = null;
    let checkError: string | null = null;
    let minEnvoyHomeOk = true;
    let updateAvailable = false;

    if (otaChecksEnabled()) {
      try {
        const manifest = await this.fetchManifest(manifestUrlFromEnv());
        latestCommit = manifest.harnessCommit;
        latestHarnessVersion = manifest.harnessVersion ?? null;
        minEnvoyHomeOk = semverGte(this.appVersion, manifest.minEnvoyHome ?? "0.0.0");
        const latest = latestCommit ?? "";
        updateAvailable =
          minEnvoyHomeOk &&
          FULL_COMMIT.test(latest) &&
          (!FULL_COMMIT.test(activeCommit) || latest !== activeCommit);
      } catch (err) {
        checkError = err instanceof Error ? err.message : String(err);
      }
    }

    return {
      bundledCommit,
      active,
      updateAvailable,
      latestCommit,
      latestHarnessVersion,
      checkError,
      minEnvoyHomeOk,
      appVersion: this.appVersion,
    };
  }

  async checkUpdate(): Promise<BrowserRuntimeStatus> {
    return this.getStatus();
  }

  async applyUpdate(input?: { commit?: string }): Promise<{ ok: true; harnessCommit: string; restartRequired: true }> {
    if (!otaChecksEnabled()) {
      throw Object.assign(new Error("envoyhome.browser_runtime_ota_disabled"), { code: "bad_params" });
    }
    const manifest = await this.fetchManifest(manifestUrlFromEnv());
    if (!semverGte(this.appVersion, manifest.minEnvoyHome ?? "0.0.0")) {
      throw Object.assign(
        new Error(`envoyhome.browser_runtime_incompatible: need EnvoyHome ${manifest.minEnvoyHome}`),
        { code: "bad_params" },
      );
    }
    if (input?.commit && input.commit !== manifest.harnessCommit) {
      throw Object.assign(new Error("envoyhome.browser_runtime_commit_mismatch"), { code: "bad_params" });
    }
    const art = pickArtifact(manifest);
    const base = runtimeBase(this.paths.stateDir);
    const staging = join(base, "staging", manifest.harnessCommit);
    const archivePath = join(staging, art.fileName);
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging, { recursive: true });

    const url = releaseAssetUrl(manifest, art.fileName);
    const maxBytes = Math.max(art.sizeBytes * 2, 512 * 1024 * 1024);
    await this.downloadFile(url, archivePath, maxBytes);
    verifySha256(archivePath, art.sha256);

    const extractDir = join(staging, "pack");
    await extractArchive(archivePath, extractDir);
    const extractedRoot = existsSync(join(extractDir, "package.json"))
      ? extractDir
      : join(extractDir, "harness");
    if (!existsSync(join(extractedRoot, "package.json"))) {
      throw new Error("pack missing package.json");
    }
    verifyPackManifest(extractedRoot, manifest.harnessCommit);

    const prev = readActiveRuntime(this.paths.stateDir);
    const prevEnv = process.env.ENVOYHOME_BROWSER_RUNTIME_DIR;
    process.env.ENVOYHOME_BROWSER_RUNTIME_DIR = extractedRoot;
    const probe = await this.probeRuntime();
    if (probe.status !== "ready") {
      if (prevEnv === undefined) delete process.env.ENVOYHOME_BROWSER_RUNTIME_DIR;
      else process.env.ENVOYHOME_BROWSER_RUNTIME_DIR = prevEnv;
      await rm(staging, { recursive: true, force: true });
      throw Object.assign(
        new Error(`envoyhome.browser_runtime_probe_failed: ${probe.installHint}`),
        { code: "execution" },
      );
    }

    if (prev?.packRoot && existsSync(prev.packRoot)) {
      const prevDir = join(base, PREVIOUS_DIR);
      await rm(prevDir, { recursive: true, force: true });
      try {
        await rename(prev.packRoot, join(prevDir, "pack"));
      } catch {
        // Best-effort; bundled fallback remains.
      }
    }

    const stablePack = join(base, ACTIVE_PACK_DIR);
    await rm(stablePack, { recursive: true, force: true });
    await mkdir(join(base, "active"), { recursive: true });
    await rename(extractedRoot, stablePack);
    const packRoot = stablePack;
    process.env.ENVOYHOME_BROWSER_RUNTIME_DIR = packRoot;
    if (this.bundleDir) applyHarnessRuntimeOverlay(this.bundleDir, packRoot);

    const record: BrowserRuntimeActiveRecord = {
      harnessCommit: manifest.harnessCommit,
      runtimeApiVersion: manifest.runtimeApiVersion ?? 1,
      appliedAt: new Date().toISOString(),
      packRoot,
      ...(manifest.harnessVersion ? { harnessVersion: manifest.harnessVersion } : {}),
      ...(prev?.harnessCommit ? { previousCommit: prev.harnessCommit } : {}),
    };
    await writeFile(join(base, ACTIVE_FILE), `${JSON.stringify(record, null, 2)}\n`, "utf8");
    return { ok: true, harnessCommit: manifest.harnessCommit, restartRequired: true };
  }

  async revert(): Promise<{ ok: true; harnessCommit: string | null; restartRequired: true }> {
    const base = runtimeBase(this.paths.stateDir);
    const activeFile = join(base, ACTIVE_FILE);
    await rm(activeFile, { force: true });
    await rm(join(base, ACTIVE_PACK_DIR), { recursive: true, force: true });
    delete process.env.ENVOYHOME_BROWSER_RUNTIME_DIR;
    const bundled = readBundledHarnessCommit(this.bundleDir);
    return { ok: true, harnessCommit: bundled, restartRequired: true };
  }
}