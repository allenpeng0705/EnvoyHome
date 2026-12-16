import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyWebSearchFailure,
  describeWebSearchFailure,
  enrichWebSearchTimingFields,
  webSearchPayloadForModel,
} from "../dist/web-search-failure.js";

test("classify: spurious harness timeout at ~2s vs 420s cap", () => {
  const c = classifyWebSearchFailure({
    resultText: "tool timed out after 420000ms",
    toolDurationMs: 2_000,
  });
  assert.equal(c.failureKind, "tool_error_text");
  assert.equal(c.elapsedMs, 2_000);
});

test("classify: harness tool timeout (plain text)", () => {
  const c = classifyWebSearchFailure({
    resultText: "tool timed out after 240000ms",
    toolDurationMs: 240_000,
  });
  assert.equal(c.failureKind, "harness_tool_timeout");
  assert.equal(c.harnessExecutorBudgetMs, 240_000);
  assert.equal(c.elapsedMs, 240_000);
});

test("classify: serp wall vs inner timeout from timing", () => {
  const inner = classifyWebSearchFailure({
    payload: {
      code: "timeout",
      error: "timeout",
      elapsedMs: 8_000,
      budgetMs: 120_000,
    },
  });
  assert.equal(inner.failureKind, "serp_inner_timeout");

  const wall = classifyWebSearchFailure({
    payload: {
      code: "timeout",
      error: "timeout",
      elapsedMs: 100_000,
      budgetMs: 120_000,
    },
  });
  assert.equal(wall.failureKind, "serp_wall_timeout");
});

test("enrich: 8s timeout strips budgetMs from model JSON", () => {
  const enriched = enrichWebSearchTimingFields({
    code: "timeout",
    error: "timeout",
    elapsedMs: 8_200,
    budgetMs: 120_000,
    results: [],
    provider: "duckduckgo",
  });
  assert.match(String(enriched.timingSummary), /8.?200/);
  assert.match(String(enriched.timingSummary), /not 120s/i);
  const model = webSearchPayloadForModel(enriched);
  assert.equal(model.budgetMs, undefined);
  assert.equal(model.elapsedMs, 8_200);
});

test("classify: fast captcha is not timeout", () => {
  const c = classifyWebSearchFailure({
    payload: {
      code: "captcha_or_block",
      elapsedMs: 2_100,
      budgetMs: 180_000,
    },
  });
  assert.equal(c.failureKind, "serp_captcha_or_block");
  assert.match(describeWebSearchFailure(c.failureKind), /CAPTCHA/i);
});