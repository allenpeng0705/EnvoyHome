import { test } from "node:test";
import assert from "node:assert/strict";
import {
  oasisBrowserSdkImportHref,
  probeOasisRuntimeViaHarness,
} from "../dist/harness-oasis-bridge.js";

test("Oasis SDK resolves via envoy-harness dependency tree (V-OASIS-H-1)", () => {
  const href = oasisBrowserSdkImportHref();
  assert.match(href, /oasiswww\/browser/);
  assert.match(href, /^file:/);
});

test("probeOasisRuntimeViaHarness reports missing on unsupported platform or when VM flag off", async () => {
  const probe = await probeOasisRuntimeViaHarness();
  assert.ok(probe.status === "ready" || probe.status === "missing");
  if (probe.status === "missing") {
    assert.ok(probe.installHint.length > 0);
  }
});