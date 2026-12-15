/**
 * Obscura managed download — GitHub release pin + sha256 (Design §9.5f Stage D).
 * Windows: prefer IPv4 (broken IPv6) and fall back to curl.exe when Node fetch fails.
 */

import { createWriteStream, existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import dns from "node:dns";
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { isAllowedObscuraOriginHost } from "./obscura-catalog.js";
import { isBlockedHostname } from "./skill-remote.js";

let ipv4PreferApplied = false;

/** Node on Windows often tries IPv6 first; many home nets break v6-only paths to GitHub CDN. */
export function preferIpv4FirstForOutbound(): void {
  if (ipv4PreferApplied) return;
  ipv4PreferApplied = true;
  if (process.platform === "win32") {
    try {
      dns.setDefaultResultOrder("ipv4first");
    } catch {
      /* Node < 17 */
    }
  }
}

export function formatObscuraNetworkError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const parts: string[] = [];
  if (err.message.trim()) parts.push(err.message.trim());
  const cause = (err as Error & { cause?: unknown }).cause;
  if (cause instanceof Error && cause.message.trim()) {
    parts.push(cause.message.trim());
  } else if (cause !== undefined && cause !== null) {
    parts.push(String(cause));
  }
  const code = (err as Error & { code?: string }).code;
  if (code && !parts.some((p) => p.includes(code))) parts.push(code);
  return parts.join(": ") || "unknown network error";
}

export function shouldRetryObscuraDownloadWithCurl(err: unknown): boolean {
  if (process.platform !== "win32") return false;
  const text = formatObscuraNetworkError(err).toLowerCase();
  if (/http 5\d\d/.test(text) || /http 502/.test(text) || /http 503/.test(text)) {
    return true;
  }
  return (
    text.includes("fetch failed") ||
    text.includes("enotfound") ||
    text.includes("eai_again") ||
    text.includes("econnrefused") ||
    text.includes("econnreset") ||
    text.includes("etimedout") ||
    text.includes("ehostunreach") ||
    text.includes("certificate") ||
    text.includes("tls") ||
    text.includes("unable to verify") ||
    text.includes("self signed")
  );
}

function wrapObscuraDownloadFailed(err: unknown): Error {
  const text = formatObscuraNetworkError(err);
  if (text.startsWith("envoyhome.obscura_")) {
    return err instanceof Error ? err : new Error(text);
  }
  return new Error(`envoyhome.obscura_download_failed: ${text}`);
}

export function resolveWindowsCurlExe(): string | null {
  if (process.platform !== "win32") return null;
  const root = process.env.SystemRoot ?? process.env.WINDIR;
  if (root) {
    const bundled = join(root, "System32", "curl.exe");
    if (existsSync(bundled)) return bundled;
  }
  return "curl.exe";
}

async function sha256File(path: string): Promise<string> {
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

async function verifySha256AndCommit(input: {
  partialPath: string;
  destPath: string;
  expectedSha256: string;
  maxBytes: number;
}): Promise<void> {
  const expected = input.expectedSha256.toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expected)) {
    throw new Error("envoyhome.obscura_bad_catalog: sha256 must be 64 hex chars");
  }
  const digest = await sha256File(input.partialPath);
  if (digest !== expected) {
    throw new Error(
      `envoyhome.obscura_hash_mismatch: expected ${expected}, got ${digest}`,
    );
  }
  const { stat } = await import("node:fs/promises");
  const st = await stat(input.partialPath);
  if (st.size > input.maxBytes) {
    throw new Error(
      `envoyhome.obscura_download_failed: exceeded size cap ${input.maxBytes}`,
    );
  }
  await rename(input.partialPath, input.destPath);
}

export async function fetchObscuraAllowingRedirects(
  startUrl: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<Response> {
  let current = startUrl;
  for (let hop = 0; hop < 8; hop++) {
    const parsed = new URL(current);
    if (parsed.protocol !== "https:") {
      throw new Error("envoyhome.obscura_bad_url: only https downloads allowed");
    }
    if (hop === 0 && !isAllowedObscuraOriginHost(parsed.hostname)) {
      throw new Error(
        `envoyhome.obscura_bad_url: origin host ${parsed.hostname} refused`,
      );
    }
    if (isBlockedHostname(parsed.hostname)) {
      throw new Error(
        `envoyhome.obscura_bad_url: host ${parsed.hostname} refused (private/link-local)`,
      );
    }
    const res = await fetchImpl(current, { redirect: "manual", signal });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) {
        throw new Error("envoyhome.obscura_download_failed: redirect without Location");
      }
      const next = new URL(loc, current);
      if (next.protocol !== "https:") {
        throw new Error(
          `envoyhome.obscura_bad_url: redirect to ${next.protocol} refused`,
        );
      }
      if (isBlockedHostname(next.hostname)) {
        throw new Error(
          `envoyhome.obscura_bad_url: redirect host ${next.hostname} refused (private/link-local)`,
        );
      }
      if (!isAllowedObscuraOriginHost(next.hostname)) {
        throw new Error(
          `envoyhome.obscura_bad_url: redirect host ${next.hostname} refused`,
        );
      }
      await res.body?.cancel().catch(() => undefined);
      current = next.toString();
      continue;
    }
    return res;
  }
  throw new Error("envoyhome.obscura_download_failed: too many redirects");
}

async function downloadObscuraViaFetch(input: {
  url: string;
  destPath: string;
  signal: AbortSignal;
  onProgress: (received: number, total?: number) => void;
  maxBytes: number;
  expectedSha256: string;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  preferIpv4FirstForOutbound();
  const res = await fetchObscuraAllowingRedirects(
    input.url,
    input.fetchImpl ?? fetch,
    input.signal,
  );
  if (!res.ok || !res.body) {
    throw new Error(`envoyhome.obscura_download_failed: HTTP ${res.status}`);
  }
  const totalHeader = res.headers.get("content-length");
  const total = totalHeader ? Number(totalHeader) : undefined;
  if (Number.isFinite(total) && (total as number) > input.maxBytes) {
    throw new Error(
      `envoyhome.obscura_download_failed: Content-Length ${total} exceeds cap ${input.maxBytes}`,
    );
  }
  await mkdir(join(input.destPath, ".."), { recursive: true });
  const partial = `${input.destPath}.partial`;
  const file = createWriteStream(partial);
  const reader = res.body.getReader();
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      received += value.byteLength;
      if (received > input.maxBytes) {
        throw new Error(
          `envoyhome.obscura_download_failed: exceeded size cap ${input.maxBytes}`,
        );
      }
      await new Promise<void>((resolve, reject) => {
        file.write(Buffer.from(value), (err) => (err ? reject(err) : resolve()));
      });
      input.onProgress(received, Number.isFinite(total) ? total : undefined);
    }
    await new Promise<void>((resolve, reject) => {
      file.end((err: Error | null | undefined) => (err ? reject(err) : resolve()));
    });
    await verifySha256AndCommit({
      partialPath: partial,
      destPath: input.destPath,
      expectedSha256: input.expectedSha256,
      maxBytes: input.maxBytes,
    });
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    file.destroy();
    await rm(partial, { force: true }).catch(() => undefined);
    throw err;
  }
}

type SpawnFn = typeof spawn;

async function downloadObscuraViaCurl(input: {
  url: string;
  destPath: string;
  signal: AbortSignal;
  maxBytes: number;
  expectedSha256: string;
  onProgress: (received: number, total?: number) => void;
  curlExe: string;
  spawnImpl?: SpawnFn;
}): Promise<void> {
  const parsed = new URL(input.url);
  if (parsed.protocol !== "https:" || !isAllowedObscuraOriginHost(parsed.hostname)) {
    throw new Error(`envoyhome.obscura_bad_url: curl origin host ${parsed.hostname} refused`);
  }
  await mkdir(join(input.destPath, ".."), { recursive: true });
  const partial = `${input.destPath}.partial`;
  await rm(partial, { force: true }).catch(() => undefined);

  const spawnFn = input.spawnImpl ?? spawn;
  const args = [
    "-fSL",
    "--max-redirs",
    "8",
    "--retry",
    "2",
    "--retry-delay",
    "1",
    "--connect-timeout",
    "30",
    "--max-time",
    "600",
    "-o",
    partial,
    input.url,
  ];

  try {
    await new Promise<void>((resolve, reject) => {
      let child: ChildProcess;
      try {
        child = spawnFn(input.curlExe, args, {
          stdio: ["ignore", "ignore", "pipe"],
          windowsHide: true,
        });
      } catch (err) {
        reject(err);
        return;
      }
      let stderr = "";
      child.stderr?.on("data", (chunk: Buffer | string) => {
        stderr += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      });
      const onAbort = () => {
        child.kill();
      };
      if (input.signal.aborted) {
        onAbort();
      } else {
        input.signal.addEventListener("abort", onAbort, { once: true });
      }
      child.on("error", (err) => {
        input.signal.removeEventListener("abort", onAbort);
        reject(err);
      });
      child.on("close", (code) => {
        input.signal.removeEventListener("abort", onAbort);
        if (input.signal.aborted) {
          reject(new Error("envoyhome.obscura_download_failed: cancelled"));
          return;
        }
        if (code !== 0) {
          const tail = stderr.trim().slice(0, 280);
          reject(
            new Error(
              `envoyhome.obscura_download_failed: curl exited ${code}${tail ? `: ${tail}` : ""}`,
            ),
          );
          return;
        }
        resolve();
      });
    });

    const { stat } = await import("node:fs/promises");
    const st = await stat(partial);
    input.onProgress(st.size, st.size);
    await verifySha256AndCommit({
      partialPath: partial,
      destPath: input.destPath,
      expectedSha256: input.expectedSha256,
      maxBytes: input.maxBytes,
    });
  } catch (err) {
    await rm(partial, { force: true }).catch(() => undefined);
    throw err;
  }
}

export async function downloadObscuraArchive(input: {
  url: string;
  destPath: string;
  signal: AbortSignal;
  onProgress: (received: number, total?: number) => void;
  maxBytes: number;
  expectedSha256: string;
  fetchImpl?: typeof fetch;
  spawnImpl?: SpawnFn;
  /** Test hook — force curl path without fetch failure. */
  forceCurl?: boolean;
}): Promise<void> {
  if (input.forceCurl && process.platform === "win32") {
    const curl = resolveWindowsCurlExe();
    if (!curl) throw new Error("envoyhome.obscura_download_failed: curl.exe not found");
    await downloadObscuraViaCurl({ ...input, curlExe: curl });
    return;
  }
  try {
    await downloadObscuraViaFetch(input);
  } catch (err) {
    if (shouldRetryObscuraDownloadWithCurl(err)) {
      const curl = resolveWindowsCurlExe();
      if (curl) {
        try {
          await downloadObscuraViaCurl({ ...input, curlExe: curl });
          return;
        } catch (curlErr) {
          throw wrapObscuraDownloadFailed(
            new Error(
              `${formatObscuraNetworkError(curlErr)} (after fetch: ${formatObscuraNetworkError(err)})`,
            ),
          );
        }
      }
    }
    throw wrapObscuraDownloadFailed(err);
  }
}