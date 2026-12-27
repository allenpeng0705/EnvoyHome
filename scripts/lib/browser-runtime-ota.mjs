/**
 * Browser runtime OTA — shared manifest fetch/compare/verify (EnvoyHome + EnvoyCoder).
 * Spec: design_doc/agreed/Browser-Runtime-OTA.md
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const CHANNEL_ID = "envoy-harness-runtime";
export const RUNTIME_API_VERSION = 1;
export const MANIFEST_SCHEMA_VERSION = 1;

export const DEFAULT_HARNESS_RELEASES_MANIFEST_URL =
  "https://github.com/allenpeng0705/envoy-harness/releases/latest/download/manifest.json";

/**
 * @param {string} url
 * @param {RequestInit} [init]
 */
export async function fetchManifest(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    redirect: "follow",
    headers: { Accept: "application/json", ...(init.headers ?? {}) },
  });
  if (!res.ok) {
    throw new Error(`browser_runtime_ota: manifest HTTP ${res.status} for ${url}`);
  }
  const body = await res.json();
  validateManifest(body);
  return body;
}

/**
 * @param {unknown} raw
 * @returns {asserts raw is import('./browser-runtime-ota.mjs').RuntimeManifest}
 */
export function validateManifest(raw) {
  if (!raw || typeof raw !== "object") {
    throw new Error("browser_runtime_ota: manifest must be an object");
  }
  const m = /** @type {Record<string, unknown>} */ (raw);
  if (m.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    throw new Error(`browser_runtime_ota: unsupported schemaVersion ${String(m.schemaVersion)}`);
  }
  if (m.channelId !== CHANNEL_ID) {
    throw new Error(`browser_runtime_ota: unexpected channelId ${String(m.channelId)}`);
  }
  if (typeof m.runtimeApiVersion !== "number" || m.runtimeApiVersion < 1) {
    throw new Error("browser_runtime_ota: invalid runtimeApiVersion");
  }
  if (typeof m.harnessCommit !== "string" || !/^[0-9a-f]{40}$/.test(m.harnessCommit)) {
    throw new Error("browser_runtime_ota: harnessCommit must be 40-char hex");
  }
  if (!Array.isArray(m.artifacts) || m.artifacts.length === 0) {
    throw new Error("browser_runtime_ota: artifacts required");
  }
  for (const a of m.artifacts) {
    if (!a || typeof a !== "object") throw new Error("browser_runtime_ota: invalid artifact");
    const art = /** @type {Record<string, unknown>} */ (a);
    if (typeof art.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(art.sha256)) {
      throw new Error("browser_runtime_ota: artifact sha256 required");
    }
  }
}

/**
 * @param {{ platform?: string; arch?: string }} [opts]
 * @param {import('./browser-runtime-ota.mjs').RuntimeManifest} manifest
 */
export function artifactForPlatform(manifest, opts = {}) {
  const platform = opts.platform ?? process.platform;
  const arch = opts.arch ?? process.arch;
  const hit = manifest.artifacts.find((a) => a.platform === platform && a.arch === arch);
  if (!hit) {
    throw new Error(`browser_runtime_ota: no artifact for ${platform}-${arch}`);
  }
  return hit;
}

/**
 * @param {string} activeCommit 40-char or ""
 * @param {string} latestCommit 40-char
 */
export function isNewerRuntime(activeCommit, latestCommit) {
  if (!/^[0-9a-f]{40}$/.test(latestCommit)) return false;
  if (!/^[0-9a-f]{40}$/.test(activeCommit)) return true;
  return activeCommit !== latestCommit;
}

/**
 * @param {string} filePath
 * @param {string} expectedSha256 hex
 */
export function verifyFileSha256(filePath, expectedSha256) {
  const buf = readFileSync(filePath);
  const hash = createHash("sha256").update(buf).digest("hex");
  if (hash !== expectedSha256.toLowerCase()) {
    throw new Error(`browser_runtime_ota: sha256 mismatch for ${filePath}`);
  }
}

/**
 * Loose semver: true if `current` >= `minimum` (numeric tuple).
 * @param {string} current
 * @param {string} minimum
 */
export function semverGte(current, minimum) {
  const parse = (s) => s.trim().split(/[.-]/).map((p) => parseInt(p, 10) || 0);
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

/**
 * @typedef {Object} RuntimeArtifact
 * @property {string} platform
 * @property {string} arch
 * @property {string} fileName
 * @property {string} sha256
 * @property {number} sizeBytes
 * @property {string} [url]
 */

/**
 * @typedef {Object} RuntimeManifest
 * @property {1} schemaVersion
 * @property {'envoy-harness-runtime'} channelId
 * @property {number} runtimeApiVersion
 * @property {string} harnessCommit
 * @property {string} harnessVersion
 * @property {string} releasedAt
 * @property {Record<string, string>} oasis
 * @property {RuntimeArtifact[]} artifacts
 * @property {string} minEnvoyHome
 * @property {string} minEnvoyDev
 * @property {string} [minEnvoyMesh]
 * @property {string} [notesUrl]
 */