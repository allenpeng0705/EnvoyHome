#!/usr/bin/env node
/**
 * Local E2E: serve /tmp pack + run Home BrowserRuntimeOta apply (no GitHub).
 * Prereq: `node ../envoy-harness/scripts/build-runtime-pack.mjs --out /tmp/eh-runtime-pack`
 *
 * Usage: node scripts/smoke-browser-runtime-local-apply.mjs
 */

import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { fileURLToPath } from "node:url";

const packDir = process.env.ENVOYHOME_RUNTIME_PACK_DIR?.trim() || "/tmp/eh-runtime-pack";
const manifestPath = join(packDir, "manifest.json");
if (!existsSync(manifestPath)) {
  console.error(`missing ${manifestPath} — build harness runtime pack first`);
  process.exit(2);
}

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const art = manifest.artifacts?.[0];
if (!art?.fileName) {
  console.error("manifest has no artifacts[0]");
  process.exit(2);
}

const port = 19427;
const base = `http://127.0.0.1:${port}`;
manifest.artifacts = manifest.artifacts.map((a) => ({
  ...a,
  url: `${base}/${basename(a.fileName)}`,
}));

const server = createServer((req, res) => {
  const name = basename(req.url ?? "/");
  if (name === "manifest.json") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(manifest));
    return;
  }
  const file = join(packDir, name);
  if (!existsSync(file)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200);
  res.end(readFileSync(file));
});

await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));

const daemonDist = fileURLToPath(
  new URL("../packages/daemon/dist/browser-runtime-ota.js", import.meta.url),
);
const { BrowserRuntimeOtaService, readActiveRuntime, ACTIVE_PACK_DIR } = await import(daemonDist);

const stateDir = await mkdtemp(join(tmpdir(), "eh-local-ota-"));
const bundleDir = join(stateDir, "bundle");
await import("node:fs/promises").then((fs) => fs.mkdir(bundleDir, { recursive: true }));

process.env.ENVOYHOME_RUNTIME_OTA_URL = `${base}/manifest.json`;

const svc = new BrowserRuntimeOtaService(
  { stateDir },
  "0.7.4",
  bundleDir,
  { probe: async () => ({ status: "ready", installHint: "" }) },
);

try {
  const applied = await svc.applyUpdate();
  const active = readActiveRuntime(stateDir);
  if (!active || !existsSync(join(stateDir, "browser-runtime", ACTIVE_PACK_DIR, "package.json"))) {
    throw new Error("active pack missing after apply");
  }
  console.log(
    `smoke-browser-runtime-local-apply: OK commit=${applied.harnessCommit.slice(0, 12)} pack=${active.packRoot}`,
  );
} finally {
  server.close();
}