#!/usr/bin/env node
/**
 * Optional smoke: validate the latest envoy-harness **runtime** release manifest.
 * Uses HTTPS `fetch` first; falls back to `gh api` when GitHub is slow/blocked.
 * Skips (exit 0) when no `runtime-v*` release exists yet.
 *
 * Usage:
 *   node scripts/smoke-browser-runtime-github.mjs
 *   ENVOYHOME_RUNTIME_OTA_URL=https://…/manifest.json node scripts/smoke-browser-runtime-github.mjs
 */

import { spawnSync } from "node:child_process";

import { validateManifest } from "./lib/browser-runtime-ota.mjs";

const DEFAULT_MANIFEST_URL =
  "https://github.com/allenpeng0705/envoy-harness/releases/latest/download/manifest.json";

const url = (process.env.ENVOYHOME_RUNTIME_OTA_URL ?? "").trim() || DEFAULT_MANIFEST_URL;

async function fetchManifestHttp(target) {
  const res = await fetch(target, {
    redirect: "follow",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  return res;
}

function fetchManifestViaGh() {
  const list = spawnSync(
    "gh",
    [
      "release",
      "list",
      "-R",
      "allenpeng0705/envoy-harness",
      "--json",
      "tagName,publishedAt",
      "--limit",
      "30",
    ],
    { encoding: "utf8" },
  );
  if (list.status !== 0) return null;
  /** @type {Array<{ tagName: string; publishedAt: string }>} */
  let rows;
  try {
    rows = JSON.parse(list.stdout);
  } catch {
    return null;
  }
  const runtimeTags = rows
    .filter((r) => /^runtime-v/i.test(r.tagName))
    .sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));
  const tag = runtimeTags[0]?.tagName;
  if (!tag) return null;

  const asset = spawnSync(
    "gh",
    [
      "release",
      "download",
      tag,
      "-R",
      "allenpeng0705/envoy-harness",
      "--pattern",
      "manifest.json",
      "--dir",
      "/tmp",
      "--clobber",
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  if (asset.status !== 0) {
    const api = spawnSync(
      "gh",
      ["api", `repos/allenpeng0705/envoy-harness/releases/tags/${tag}`],
      { encoding: "utf8" },
    );
    if (api.status !== 0) return null;
    const release = JSON.parse(api.stdout);
    const manifestAsset = (release.assets ?? []).find((a) => a.name === "manifest.json");
    if (!manifestAsset?.browser_download_url) return null;
    return { downloadUrl: manifestAsset.browser_download_url, tag };
  }
  return { localPath: "/tmp/manifest.json", tag };
}

async function loadManifestFromGh(fallback) {
  if (fallback.localPath) {
    const fs = await import("node:fs/promises");
    return { body: JSON.parse(await fs.readFile(fallback.localPath, "utf8")), tag: fallback.tag };
  }
  const res = await fetch(fallback.downloadUrl, {
    redirect: "follow",
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`gh asset HTTP ${res.status}`);
  return { body: await res.json(), tag: fallback.tag };
}

let body;
let source = url;

try {
  const res = await fetchManifestHttp(url);
  if (res.status === 404) {
    console.log("smoke-browser-runtime-github: no release at latest/download (404)");
    const gh = fetchManifestViaGh();
    if (!gh) {
      console.log("smoke-browser-runtime-github: no runtime-v* release yet — skip");
      process.exit(0);
    }
    const loaded = await loadManifestFromGh(gh);
    body = loaded.body;
    source = `gh tag ${loaded.tag}`;
  } else if (!res.ok) {
    console.error(`smoke-browser-runtime-github: HTTP ${res.status}`);
    process.exit(1);
  } else {
    body = await res.json();
  }
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  console.log(`smoke-browser-runtime-github: fetch failed (${msg}); trying gh…`);
  const gh = fetchManifestViaGh();
  if (!gh) {
    console.log("smoke-browser-runtime-github: no runtime-v* release via gh — skip");
    process.exit(0);
  }
  try {
    const loaded = await loadManifestFromGh(gh);
    body = loaded.body;
    source = `gh tag ${loaded.tag}`;
  } catch (ghErr) {
    console.log(
      `smoke-browser-runtime-github: skip (gh fallback failed): ${
        ghErr instanceof Error ? ghErr.message : String(ghErr)
      }`,
    );
    process.exit(0);
  }
}

validateManifest(body);
console.log(
  `smoke-browser-runtime-github: OK (${source}) harnessCommit=${String(body.harnessCommit).slice(0, 12)}… artifacts=${body.artifacts.length}`,
);