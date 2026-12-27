import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  applyActiveRuntimeEnv,
  readActiveRuntime,
  readBundledHarnessCommit,
} from "../dist/browser-runtime-ota.js";

test("readBundledHarnessCommit parses harness-oasis-build-info.json", async () => {
  const dir = await mkdtemp(join(tmpdir(), "eh-bundle-"));
  const commit = "a".repeat(40);
  await writeFile(
    join(dir, "harness-oasis-build-info.json"),
  `${JSON.stringify({ harness: { commit } })}\n`,
  );
  assert.equal(readBundledHarnessCommit(dir), commit);
});

test("applyActiveRuntimeEnv sets ENVOYHOME_BROWSER_RUNTIME_DIR", async () => {
  const state = await mkdtemp(join(tmpdir(), "eh-state-"));
  const commit = commitSlice();
  const pack = join(state, "browser-runtime", "staging", commit, "pack");
  await mkdir(pack, { recursive: true });
  await writeFile(join(pack, "package.json"), '{"name":"@envoymesh/envoy-harness"}\n');
  await writeFile(
    join(state, "browser-runtime", "active.json"),
    `${JSON.stringify({
      harnessCommit: commit,
      runtimeApiVersion: 1,
      appliedAt: new Date().toISOString(),
      packRoot: pack,
    })}\n`,
  );
  const prev = process.env.ENVOYHOME_BROWSER_RUNTIME_DIR;
  const active = applyActiveRuntimeEnv(state);
  assert.ok(active);
  assert.equal(process.env.ENVOYHOME_BROWSER_RUNTIME_DIR, pack);
  assert.equal(readActiveRuntime(state)?.packRoot, pack);
  if (prev === undefined) delete process.env.ENVOYHOME_BROWSER_RUNTIME_DIR;
  else process.env.ENVOYHOME_BROWSER_RUNTIME_DIR = prev;
});

function commitSlice(): string {
  return "b".repeat(40);
}