import test from "node:test";
import assert from "node:assert/strict";

import {
  isNewerRuntime,
  semverGte,
  validateManifest,
} from "../lib/browser-runtime-ota.mjs";

const sample = {
  schemaVersion: 1,
  channelId: "envoy-harness-runtime",
  runtimeApiVersion: 1,
  harnessCommit: "a".repeat(40),
  harnessVersion: "0.4.0",
  releasedAt: "2026-12-27T00:00:00.000Z",
  oasis: { "@oasiswww/browser": "0.1.0-prealpha.19" },
  artifacts: [
    {
      platform: "darwin",
      arch: "arm64",
      fileName: "harness-runtime-darwin-arm64.tar.zst",
      sha256: "b".repeat(64),
      sizeBytes: 42,
    },
  ],
  minEnvoyHome: "0.7.3",
  minEnvoyDev: "0.7.0",
};

test("validateManifest accepts v1 sample", () => {
  validateManifest(sample);
});

test("isNewerRuntime when commits differ", () => {
  assert.equal(isNewerRuntime("c".repeat(40), sample.harnessCommit), true);
  assert.equal(isNewerRuntime(sample.harnessCommit, sample.harnessCommit), false);
});

test("semverGte compares product versions", () => {
  assert.equal(semverGte("0.7.3", "0.7.3"), true);
  assert.equal(semverGte("0.7.2", "0.7.3"), false);
  assert.equal(semverGte("0.8.0", "0.7.3"), true);
});