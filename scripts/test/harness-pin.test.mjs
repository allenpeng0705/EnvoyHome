import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

import { resolveHarnessTreeCommit, readHarnessCommit } from "../lib/harness-pin.mjs";

test("resolveHarnessTreeCommit prefers git HEAD", () => {
  const dir = mkdtempSync(join(tmpdir(), "eh-harness-git-"));
  const commit = "b".repeat(40);
  try {
    spawnSync("git", ["init"], { cwd: dir, stdio: "ignore" });
    writeFileSync(join(dir, "touch.txt"), "x\n");
    spawnSync("git", ["add", "touch.txt"], { cwd: dir, stdio: "ignore" });
    spawnSync("git", ["-c", "user.email=t@t.com", "-c", "user.name=t", "commit", "-m", "t"], {
      cwd: dir,
      stdio: "ignore",
    });
    const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).stdout.trim();
    assert.equal(resolveHarnessTreeCommit(dir, {}), head);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("resolveHarnessTreeCommit falls back to ENVOY_HARNESS_COMMIT", () => {
  const dir = mkdtempSync(join(tmpdir(), "eh-not-git-"));
  const commit = "d".repeat(40);
  try {
    assert.equal(resolveHarnessTreeCommit(dir, { ENVOY_HARNESS_COMMIT: commit }), commit);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});