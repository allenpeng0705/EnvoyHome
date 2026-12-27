import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  applyActiveRuntimeEnv,
  readActiveRuntime,
  RUNTIME_DIR,
} from "../dist/browser-runtime-ota.js";

const COMMIT = "d".repeat(40);

test("readActiveRuntime rejects pack for another platform", async () => {
  const state = await mkdtemp(join(tmpdir(), "eh-ota-plat-"));
  const pack = join(state, RUNTIME_DIR, "active", "pack");
  await mkdir(pack, { recursive: true });
  await writeFile(join(pack, "package.json"), "{}\n");
  await writeFile(
    join(pack, "manifest.json"),
    `${JSON.stringify({
      harnessCommit: COMMIT,
      platform: process.platform === "win32" ? "darwin" : "win32",
      arch: "arm64",
    })}\n`,
  );
  await writeFile(
    join(state, RUNTIME_DIR, "active.json"),
    `${JSON.stringify({
      harnessCommit: COMMIT,
      runtimeApiVersion: 1,
      appliedAt: new Date().toISOString(),
      packRoot: pack,
    })}\n`,
  );
  assert.equal(readActiveRuntime(state), null);
});

test("applyActiveRuntimeEnv clears stale active.json when pack invalid", async () => {
  const state = await mkdtemp(join(tmpdir(), "eh-ota-stale-"));
  const pack = join(state, RUNTIME_DIR, "active", "pack");
  await mkdir(pack, { recursive: true });
  await writeFile(join(pack, "package.json"), "{}\n");
  await writeFile(
    join(pack, "manifest.json"),
    `${JSON.stringify({ harnessCommit: COMMIT, platform: "darwin", arch: "arm64" })}\n`,
  );
  const activeFile = join(state, RUNTIME_DIR, "active.json");
  await writeFile(
    activeFile,
    `${JSON.stringify({
      harnessCommit: COMMIT,
      runtimeApiVersion: 1,
      appliedAt: new Date().toISOString(),
      packRoot: pack,
    })}\n`,
  );
  const prev = process.env.ENVOYHOME_BROWSER_RUNTIME_DIR;
  const active =
    process.platform === "darwin" && process.arch === "arm64"
      ? applyActiveRuntimeEnv(state)
      : applyActiveRuntimeEnv(state, undefined);
  if (process.platform === "darwin" && process.arch === "arm64") {
    assert.ok(active);
  } else {
    assert.equal(active, null);
    assert.equal(existsSync(activeFile), false);
  }
  if (prev === undefined) delete process.env.ENVOYHOME_BROWSER_RUNTIME_DIR;
  else process.env.ENVOYHOME_BROWSER_RUNTIME_DIR = prev;
  await rm(state, { recursive: true, force: true });
});