// V-SKILL-1 — bundled read-only install still requires verify.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  listBundledSkillCatalog,
  parseBundledInstallRef,
  resolveDaemonBundleRoot,
} from "../dist/bundled-skills.js";
import { homePaths } from "../dist/home-paths.js";
import { SkillService } from "../dist/skills.js";

test("listBundledSkills includes household samples from package root", async () => {
  const root = resolveDaemonBundleRoot();
  assert.ok(root, "expected skills-samples beside daemon package root");
  const rows = await listBundledSkillCatalog();
  assert.ok(rows.some((r) => r.bundle === "sample" && r.id === "browser-automation"));
  for (const row of rows) {
    assert.match(row.installRef, /^(sample|harness):[a-zA-Z0-9._-]+$/);
  }
});

test("installSkill bundled copies pack but stays unverified until verifySkill", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "envoyhome-bundled-skill-"));
  const prevBundle = process.env.ENVOYHOME_DAEMON_BUNDLE_DIR;
  try {
    const pkgRoot = join(import.meta.dirname, "..");
    process.env.ENVOYHOME_DAEMON_BUNDLE_DIR = pkgRoot;
    const catalog = await listBundledSkillCatalog();
    const sample = catalog.find((r) => r.bundle === "sample");
    assert.ok(sample, "expected at least one sample skill");

    const svc = new SkillService(homePaths(stateDir));
    const installed = await svc.installSkill({
      source: "bundled",
      ref: sample.installRef,
    });
    assert.equal(installed.needsReview, true);
    const verify = await svc.verifySkill(installed.id);
    assert.equal(typeof verify.ok, "boolean");
    const tools = await svc.listVerifiedSkillToolNames();
    if (!verify.ok) {
      assert.equal(tools.includes(`skill:${installed.id}`), false);
    }
  } finally {
    if (prevBundle === undefined) delete process.env.ENVOYHOME_DAEMON_BUNDLE_DIR;
    else process.env.ENVOYHOME_DAEMON_BUNDLE_DIR = prevBundle;
    await rm(stateDir, { recursive: true, force: true });
  }
});

test("parseBundledInstallRef rejects unsafe ids", () => {
  assert.throws(() => parseBundledInstallRef("sample:../etc"), /invalid/);
  assert.throws(() => parseBundledInstallRef("nope:id"), /prefix/);
});