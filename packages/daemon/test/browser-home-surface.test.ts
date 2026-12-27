import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertChildHarnessBrowserCall,
  isHomeOnlyBrowserAction,
  toolPolicyForHelperDepth,
} from "../dist/browser-home-surface.js";

const pkgJson = JSON.parse(
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"),
    "utf8",
  ),
) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };

test("V-OASIS-H-1: @envoyhome/daemon package.json has no direct @oasiswww/* dep", () => {
  const all = { ...pkgJson.dependencies, ...pkgJson.devDependencies };
  for (const name of Object.keys(all)) {
    assert.ok(!name.startsWith("@oasiswww/"), `unexpected direct dep ${name}`);
  }
});

test("isHomeOnlyBrowserAction matches form + handoff actions", () => {
  assert.equal(isHomeOnlyBrowserAction("propose_form"), true);
  assert.equal(isHomeOnlyBrowserAction("apply_form"), true);
  assert.equal(isHomeOnlyBrowserAction("snapshot"), false);
});

test("assertChildHarnessBrowserCall allows read-only oasis_native at helper depth", () => {
  assert.doesNotThrow(() =>
    assertChildHarnessBrowserCall({
      tool: "oasis_native",
      args: { action: "observe" },
      helperDepth: 1,
    }),
  );
});

test("assertChildHarnessBrowserCall blocks act at helper depth", () => {
  assert.throws(
    () =>
      assertChildHarnessBrowserCall({
        tool: "oasis_native",
        args: { action: "act" },
        helperDepth: 1,
      }),
    /read-only/,
  );
});

test("assertChildHarnessBrowserCall ignores parent depth", () => {
  assert.doesNotThrow(() =>
    assertChildHarnessBrowserCall({
      tool: "oasis_native",
      args: { action: "act" },
      helperDepth: 0,
    }),
  );
});

test("toolPolicyForHelperDepth forces restricted for children", () => {
  assert.equal(toolPolicyForHelperDepth(1, "standard"), "restricted");
  assert.equal(toolPolicyForHelperDepth(0, "standard"), "standard");
});