import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";

import {
  harnessSkillsSourceDir,
  syncHarnessSkillsToDest,
} from "../lib/sync-harness-skills.mjs";

test("syncHarnessSkillsToDest copies only dirs with SKILL.md", () => {
  const harnessRoot = mkdtempSync(join(tmpdir(), "eh-harness-"));
  const destDir = mkdtempSync(join(tmpdir(), "eh-skills-out-"));
  const src = harnessSkillsSourceDir(harnessRoot);
  mkdirSync(join(src, "oasis-native"), { recursive: true });
  writeFileSync(join(src, "oasis-native", "SKILL.md"), "---\nname: oasis-native\n---\n");
  mkdirSync(join(src, "junk"), { recursive: true });

  const result = syncHarnessSkillsToDest({
    harnessRoot,
    destDir,
    commit: "a".repeat(40),
  });
  assert.equal(result.ok, true);
  assert.equal(result.copied, 1);
  assert.ok(existsSync(join(destDir, "oasis-native", "SKILL.md")));
  assert.ok(existsSync(join(destDir, "manifest.json")));
  assert.equal(existsSync(join(destDir, "junk")), false);

  rmSync(harnessRoot, { recursive: true, force: true });
  rmSync(destDir, { recursive: true, force: true });
});