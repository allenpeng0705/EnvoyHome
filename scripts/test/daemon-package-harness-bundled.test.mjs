/**
 * Packaging gate: @envoymesh/envoy-harness must be embedded in main.mjs (not runtime external).
 * Prevents Windows ERR_MODULE_NOT_FOUND when node_modules lacks a harness tree.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const daemonEntry = join(root, "packages", "daemon", "dist", "bin", "envoyhome-daemon.js");
const outDir = join(root, "apps", "desktop", ".test-dist-daemon");

test("packaged main.mjs bundles envoy-harness (no import-time external)", { timeout: 300_000 }, () => {
  if (!existsSync(daemonEntry)) {
    assert.fail("run `pnpm --filter @envoyhome/daemon build` first");
  }
  const metaPath = join(outDir, "esbuild-meta.json");
  const build = spawnSync(process.execPath, [join(root, "apps", "desktop", "scripts", "build-daemon.mjs"), "--package"], {
    cwd: join(root, "apps", "desktop"),
    env: {
      ...process.env,
      ENVOYHOME_DAEMON_PACKAGE: "1",
      ENVOYHOME_DAEMON_OUT: outDir,
    },
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  if (build.status !== 0) {
    assert.fail(build.stderr || build.stdout || `build-daemon exit ${build.status}`);
  }

  const main = join(outDir, "main.mjs");
  assert.ok(existsSync(main), "main.mjs written");

  const meta = JSON.parse(readFileSync(metaPath, "utf8"));
  let harnessExternal = false;
  for (const output of Object.values(meta.outputs ?? {})) {
    for (const imp of output.imports ?? []) {
      if (imp.external && imp.path === "@envoymesh/envoy-harness") {
        harnessExternal = true;
      }
    }
  }
  assert.equal(
    harnessExternal,
    false,
    "@envoymesh/envoy-harness must not be an esbuild external in package mode",
  );

  const text = readFileSync(main, "utf8");
  assert.ok(
    text.includes("envoy-harness") || text.length > 500_000,
    "main.mjs should embed harness code (heuristic size/symbol check)",
  );
  assert.ok(
    existsSync(join(outDir, "node_modules", "pngjs", "package.json")),
    "packaged daemon must stage pngjs (harness visual-diff createRequire)",
  );
  assert.ok(
    existsSync(join(outDir, "node_modules", "pixelmatch", "package.json")),
    "packaged daemon must stage pixelmatch",
  );
});