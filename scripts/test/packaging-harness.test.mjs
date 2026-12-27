import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";

import {
  latestHarnessCommit,
  resolveLatestHarnessCommitForPack,
  resolvePackHarnessCommit,
} from "../lib/packaging-harness.mjs";

test("latestHarnessCommit parses git ls-remote main", () => {
  const commit = "a".repeat(40);
  const out = latestHarnessCommit("https://example.invalid/h.git", () => ({
    status: 0,
    stdout: `${commit}\trefs/heads/main\n`,
    stderr: "",
  }));
  assert.equal(out, commit);
});

test("resolveLatestHarnessCommitForPack falls back to sibling HEAD when ls-remote fails", () => {
  const harnessDir = mkdtempSync(join(tmpdir(), "eh-pack-harness-"));
  mkdirSync(join(harnessDir, "packages", "envoy-harness"), { recursive: true });
  writeFileSync(join(harnessDir, "packages", "envoy-harness", "package.json"), "{}");
  spawnSync("git", ["init"], { cwd: harnessDir, stdio: "ignore" });
  writeFileSync(join(harnessDir, "touch.txt"), "x\n");
  spawnSync("git", ["add", "touch.txt"], { cwd: harnessDir, stdio: "ignore" });
  spawnSync(
    "git",
    ["-c", "user.email=t@t.com", "-c", "user.name=t", "commit", "-m", "t"],
    { cwd: harnessDir, stdio: "ignore" },
  );
  const sibling = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: harnessDir,
    encoding: "utf8",
  }).stdout.trim();
  try {
    const resolved = resolveLatestHarnessCommitForPack(
      { ENVOY_HARNESS_DIR: harnessDir },
      (cmd, args) => {
        if (cmd === "git" && args[0] === "ls-remote") {
          return { status: 1, stdout: "", stderr: "ETIMEDOUT", error: new Error("ETIMEDOUT") };
        }
        return spawnSync(cmd, args, { encoding: "utf8" });
      },
    );
    assert.equal(resolved.commit, sibling);
    assert.match(resolved.from, /offline/);
    assert.equal(resolved.source, "sibling");
  } finally {
    rmSync(harnessDir, { recursive: true, force: true });
  }
});

test("resolvePackHarnessCommit accepts explicit SHA in ENVOYHOME_HARNESS_UPDATE", () => {
  const commit = "c".repeat(40);
  const resolved = resolvePackHarnessCommit({
    ENVOYHOME_HARNESS_UPDATE: commit,
    ENVOY_HARNESS_COMMIT: "",
  });
  assert.equal(resolved.commit, commit);
  assert.equal(resolved.source, "override");
});