import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";

import { harnessWorkspaceInstallReady } from "../lib/build-harness-embed.mjs";

test("harnessWorkspaceInstallReady requires oasis + linked envoy-process", () => {
  const root = mkdtempSync(join(tmpdir(), "eh-embed-ready-"));
  try {
    const harnessPkg = join(root, "packages", "envoy-harness");
    mkdirSync(join(harnessPkg, "node_modules", "@oasiswww", "browser"), { recursive: true });
    writeFileSync(join(harnessPkg, "node_modules", "@oasiswww", "browser", "package.json"), "{}");
    assert.equal(harnessWorkspaceInstallReady(root), false);
    mkdirSync(join(harnessPkg, "node_modules", "@envoymesh", "envoy-process"), { recursive: true });
    writeFileSync(
      join(harnessPkg, "node_modules", "@envoymesh", "envoy-process", "package.json"),
      "{}",
    );
    assert.equal(harnessWorkspaceInstallReady(root), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});