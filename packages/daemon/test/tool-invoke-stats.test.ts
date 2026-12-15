import { test } from "node:test";
import assert from "node:assert/strict";
import {
  __resetToolInvokeStatsForTests,
  recordToolInvokeStyle,
  toolInvokeStyleStatsSummary,
} from "../dist/tool-invoke-stats.js";

test("tool invoke stats aggregates native vs fence proposals", () => {
  __resetToolInvokeStatsForTests();
  assert.equal(toolInvokeStyleStatsSummary(), null);
  recordToolInvokeStyle("openai", "native");
  recordToolInvokeStyle("openai", "native");
  recordToolInvokeStyle("openai", "fence");
  const summary = toolInvokeStyleStatsSummary();
  assert.match(summary ?? "", /openai: 67% native \(2\/3 proposals\)/);
  __resetToolInvokeStatsForTests();
  assert.equal(toolInvokeStyleStatsSummary(), null);
});