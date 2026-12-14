/** Archive integrity + zip-slip + GGUF header guards for llama-server downloads. */

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, readFile, writeFile } from "node:fs/promises";
import { join, normalize, sep } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Expected sha256 (hex) per asset basename — from GitHub Releases `digest`
 * for tag b10331 (same pins as Mesh `ENVOY_LOCAL_ASSET_SHA256`). Fail closed
 * on mismatch. TOFU only applies when a basename is missing from this map.
 */
export const HOME_LLAMA_CPP_SHA256: Readonly<Record<string, string>> = {
  "llama-b10331-bin-macos-arm64.tar.gz":
    "b1e0fd9895e4601e697563c5e0ac391a81910fcc7042597bb11b13a622a746af",
  "llama-b10331-bin-macos-x64.tar.gz":
    "4974283f41924d66b98b9f3a877b1b283aef007d185cccf524a4a1f22cacba3e",
  "llama-b10331-bin-ubuntu-x64.tar.gz":
    "9984060517edf7c2436991d8f635804586530b4642490fd4afc61ffad1d9f638",
  "llama-b10331-bin-ubuntu-vulkan-x64.tar.gz":
    "eb63e47bdd562ccb4a1cfd6e4dbfd334ba494948ffe9d2e801bd6ed2301913be",
  "llama-b10331-bin-ubuntu-arm64.tar.gz":
    "b4330d32023f721fa290d80f48c56b9f4691674af8712fd0ef4c93ab2e81d71b",
  "llama-b10331-bin-win-cpu-x64.zip":
    "defec84d389193c87aa3038d2bd6b8cb7ee0c2afcabfe04fcd069343f828e848",
  "llama-b10331-bin-win-cpu-arm64.zip":
    "58249dd20fe4b4bda186c17f093f45d1310ac8ce98c046fe2b8fa5c43b85f08d",
  "llama-b10331-bin-win-cuda-12.4-x64.zip":
    "77eaf749ea4af9ff72ce989e56e9df9ca173f36189ea25d9633b33998f4f1e21",
  "cudart-llama-bin-win-cuda-12.4-x64.zip":
    "8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6",
};

/** GGUF magic ("GGUF" LE) — Adapt Mesh `envoy-local-download.ts`. */
export const GGUF_MAGIC = 0x46554747;
export const GGUF_SUPPORTED_VERSIONS: ReadonlySet<number> = new Set([2, 3]);
export const DEFAULT_GGUF_SIZE_TOLERANCE = { min: 0.5, max: 2.0 };

export async function sha256File(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on("data", (chunk: string | Buffer) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve());
  });
  return hash.digest("hex");
}

export async function verifyArchiveSha256(
  archivePath: string,
  assetName: string,
  opts?: { expectedSha256?: string; tofuDir?: string },
): Promise<string> {
  const actual = (await sha256File(archivePath)).toLowerCase();
  const pinned = (opts?.expectedSha256 ?? HOME_LLAMA_CPP_SHA256[assetName])?.toLowerCase();
  if (pinned) {
    if (actual !== pinned) {
      throw new Error(
        `envoyhome.local_engine_download_failed: sha256 mismatch for ${assetName} (got ${actual.slice(0, 12)}…)`,
      );
    }
    return actual;
  }
  const envPin = process.env.ENVOYHOME_LLAMA_SHA256?.trim().toLowerCase();
  if (envPin) {
    if (actual !== envPin) {
      throw new Error(
        `envoyhome.local_engine_download_failed: sha256 mismatch vs ENVOYHOME_LLAMA_SHA256 for ${assetName}`,
      );
    }
    return actual;
  }
  if (opts?.tofuDir) {
    const digestPath = join(opts.tofuDir, `${assetName}.sha256`);
    let recorded = "";
    try {
      recorded = (await readFile(digestPath, "utf8")).trim().toLowerCase();
    } catch {
      recorded = "";
    }
    if (recorded) {
      if (recorded !== actual) {
        throw new Error(
          `envoyhome.local_engine_download_failed: sha256 mismatch vs recorded TOFU digest for ${assetName}`,
        );
      }
    } else {
      await writeFile(digestPath, `${actual}\n`, "utf8");
    }
  }
  return actual;
}

/** Reject archive members that escape the extract root (zip-slip). */
export function assertSafeArchiveEntry(entryName: string): void {
  const n = normalize(entryName.replace(/\\/g, "/"));
  if (
    n === ".." ||
    n.startsWith("../") ||
    n.includes("/../") ||
    n.includes(`${sep}..${sep}`) ||
    n.endsWith("/..")
  ) {
    throw new Error(`envoyhome.local_engine_download_failed: unsafe archive entry ${entryName}`);
  }
  if (n.startsWith("/") || /^[A-Za-z]:/.test(n)) {
    throw new Error(`envoyhome.local_engine_download_failed: absolute archive entry ${entryName}`);
  }
}

export async function assertTarEntriesSafe(archivePath: string): Promise<void> {
  const { stdout } = await execFileAsync("tar", ["-tzf", archivePath], {
    maxBuffer: 16 * 1024 * 1024,
  });
  for (const line of stdout.split("\n")) {
    const name = line.trim();
    if (!name) continue;
    assertSafeArchiveEntry(name);
  }
}

async function assertZipEntriesSafeWindows(archivePath: string): Promise<void> {
  const ap = archivePath.replace(/'/g, "''");
  const { stdout } = await execFileAsync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      `Add-Type -AssemblyName System.IO.Compression.FileSystem; ` +
        `[IO.Compression.ZipFile]::OpenRead('${ap}').Entries | ` +
        `ForEach-Object { $_.FullName }`,
    ],
    { windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
  );
  for (const line of stdout.split(/\r?\n/)) {
    const name = line.trim();
    if (!name) continue;
    assertSafeArchiveEntry(name);
  }
}

export async function assertZipEntriesSafe(archivePath: string): Promise<void> {
  if (process.platform === "win32") {
    try {
      await assertZipEntriesSafeWindows(archivePath);
      return;
    } catch {
      // fall through to zipinfo/unzip when PowerShell listing fails
    }
  }
  try {
    const { stdout } = await execFileAsync("zipinfo", ["-1", archivePath], {
      maxBuffer: 16 * 1024 * 1024,
    });
    for (const line of stdout.split("\n")) {
      const name = line.trim();
      if (!name) continue;
      assertSafeArchiveEntry(name);
    }
    return;
  } catch {
    // fall through to unzip -Z1
  }
  const { stdout } = await execFileAsync("unzip", ["-Z1", archivePath], {
    maxBuffer: 16 * 1024 * 1024,
  });
  for (const line of stdout.split("\n")) {
    const name = line.trim();
    if (!name) continue;
    assertSafeArchiveEntry(name);
  }
}

export interface VerifyGgufFileOptions {
  expectedApproxBytes?: number;
  tolerance?: { min: number; max: number };
}

/**
 * Verify GGUF magic + version (+ optional size band). Adapt Mesh verifyGgufFile.
 * Catches HTML error pages / truncated stubs before llama-server loads them.
 */
export async function verifyGgufFile(
  path: string,
  opts: VerifyGgufFileOptions = {},
): Promise<void> {
  const file = await open(path, "r");
  try {
    const st = await file.stat();
    if (st.size < 8) {
      throw new Error(
        `envoyhome.local_engine_download_failed: file too small to be GGUF (${st.size} bytes)`,
      );
    }
    const header = Buffer.alloc(8);
    const { bytesRead } = await file.read(header, 0, 8, 0);
    if (bytesRead < 8) {
      throw new Error(
        `envoyhome.local_engine_download_failed: failed to read GGUF header`,
      );
    }
    const magic = header.readUInt32LE(0);
    if (magic !== GGUF_MAGIC) {
      const gotAscii = header
        .subarray(0, 4)
        .toString("ascii")
        .replace(/[^\x20-\x7e]/g, "?");
      throw new Error(
        `envoyhome.local_engine_download_failed: bad GGUF magic ("${gotAscii}") — not a GGUF`,
      );
    }
    const version = header.readUInt32LE(4);
    if (!GGUF_SUPPORTED_VERSIONS.has(version)) {
      throw new Error(
        `envoyhome.local_engine_download_failed: unsupported GGUF version ${version}`,
      );
    }
    if (opts.expectedApproxBytes != null && opts.expectedApproxBytes > 0) {
      const tolerance = opts.tolerance ?? DEFAULT_GGUF_SIZE_TOLERANCE;
      const minBytes = Math.floor(opts.expectedApproxBytes * tolerance.min);
      const maxBytes = Math.ceil(opts.expectedApproxBytes * tolerance.max);
      if (st.size < minBytes || st.size > maxBytes) {
        throw new Error(
          `envoyhome.local_engine_download_failed: GGUF size ${st.size} outside ${minBytes}–${maxBytes} of catalog ~${opts.expectedApproxBytes}`,
        );
      }
    }
  } finally {
    await file.close().catch(() => undefined);
  }
}

/**
 * llama-server readiness deadline by model size (Adapt Mesh resolveStartupTimeoutMs).
 * Larger GGUFs need minutes on CPU cold start; fixed 60s is too short for 9B+.
 */
export function resolveHomeLocalStartupTimeoutMs(modelSizeBytes: number): number {
  if (modelSizeBytes < 1_000_000_000) return 30_000;
  if (modelSizeBytes < 2_500_000_000) return 60_000;
  if (modelSizeBytes < 4_500_000_000) return 120_000;
  if (modelSizeBytes < 8_000_000_000) return 480_000;
  return 600_000;
}
