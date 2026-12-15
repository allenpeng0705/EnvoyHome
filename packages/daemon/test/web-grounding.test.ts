import assert from "node:assert/strict";
import test from "node:test";

import { summarizeWebGrounding } from "../dist/web-grounding.js";
import type { TracedToolStep } from "../dist/workflow-trace-materialize.js";

test("summarizeWebGrounding: none when no web tools", () => {
  const steps: TracedToolStep[] = [
    { name: "read_file", args: {}, ok: true },
  ];
  assert.deepEqual(summarizeWebGrounding(steps), { source: "none" });
});

test("summarizeWebGrounding: web_search hits + engine", () => {
  const steps: TracedToolStep[] = [
    {
      name: "web_search",
      args: { query: "douban hot" },
      ok: true,
      resultText: JSON.stringify({
        provider: "browser",
        engine: "baidu",
        results: [
          { title: "A", url: "https://movie.douban.com/subject/1/", description: "" },
          { title: "B", url: "https://movie.douban.com/subject/2/", description: "" },
        ],
      }),
    },
  ];
  const g = summarizeWebGrounding(steps);
  assert.equal(g.source, "web_search");
  assert.equal(g.hitCount, 2);
  assert.equal(g.ok, true);
  assert.equal(g.engine, "baidu");
  assert.equal(g.urls?.length, 2);
});

test("summarizeWebGrounding: runtime_missing surfaces code and ok false", () => {
  const steps: TracedToolStep[] = [
    {
      name: "web_search",
      args: { query: "电影" },
      ok: true,
      resultText: JSON.stringify({
        provider: "duckduckgo",
        results: [],
        code: "runtime_missing",
        error: "obscura_install_in_progress",
      }),
    },
  ];
  const g = summarizeWebGrounding(steps);
  assert.equal(g.source, "web_search");
  assert.equal(g.hitCount, 0);
  assert.equal(g.ok, false);
  assert.equal(g.code, "runtime_missing");
});

test("summarizeWebGrounding: harness timeout → failureKind not serp timeout", () => {
  const steps: TracedToolStep[] = [
    {
      name: "web_search",
      args: { query: "电影" },
      ok: true,
      resultText: "tool timed out after 120000ms",
      durationMs: 9_500,
    },
  ];
  const g = summarizeWebGrounding(steps);
  assert.equal(g.failureKind, "harness_tool_timeout");
  assert.equal(g.elapsedMs, 9_500);
  assert.equal(g.budgetMs, 120_000);
  assert.equal(g.ok, false);
});

test("summarizeWebGrounding: fast serp_inner_timeout", () => {
  const steps: TracedToolStep[] = [
    {
      name: "web_search",
      args: { query: "电影" },
      ok: true,
      resultText: JSON.stringify({
        provider: "duckduckgo",
        results: [],
        code: "timeout",
        error: "timeout",
        elapsedMs: 6500,
        budgetMs: 180000,
        serpEngine: "obscura",
      }),
    },
  ];
  const g = summarizeWebGrounding(steps);
  assert.equal(g.failureKind, "serp_inner_timeout");
  assert.equal(g.elapsedMs, 6500);
  assert.equal(g.budgetMs, 180_000);
});

test("summarizeWebGrounding: empty search still web_search", () => {
  const steps: TracedToolStep[] = [
    {
      name: "web_search",
      args: {},
      ok: true,
      resultText: JSON.stringify({
        provider: "duckduckgo",
        results: [],
        code: "timeout",
        error: "timeout",
      }),
    },
  ];
  const g = summarizeWebGrounding(steps);
  assert.equal(g.source, "web_search");
  assert.equal(g.hitCount, 0);
  assert.equal(g.ok, false);
  assert.equal(g.code, "timeout");
});

test("summarizeWebGrounding: last web tool wins", () => {
  const steps: TracedToolStep[] = [
    {
      name: "web_search",
      args: {},
      ok: true,
      resultText: JSON.stringify({ provider: "brave", results: [] }),
    },
    {
      name: "web_research",
      args: {},
      ok: true,
      resultText: JSON.stringify({
        provider: "browser",
        links: [{ url: "https://example.com/a", title: "A" }],
        organized: "brief",
      }),
    },
  ];
  const g = summarizeWebGrounding(steps);
  assert.equal(g.source, "web_research");
  assert.equal(g.hitCount, 1);
});

test("summarizeWebGrounding: web_extract", () => {
  const steps: TracedToolStep[] = [
    {
      name: "web_extract",
      args: { url: "https://example.com" },
      ok: true,
      resultText: JSON.stringify({
        url: "https://example.com",
        markdown: "# Hi",
        chars: 4,
      }),
    },
  ];
  const g = summarizeWebGrounding(steps);
  assert.equal(g.source, "web_extract");
  assert.equal(g.hitCount, 1);
  assert.deepEqual(g.urls, ["https://example.com"]);
});