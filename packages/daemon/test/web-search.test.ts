// V-OUT-6 — web_search config, providers, caps (Design §9.5f).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  WebSearchService,
  parseDuckDuckGoHtml,
  WEB_SEARCH_RESULT_JSON_MAX,
} from "../dist/web-search.js";
import { homePaths } from "../dist/home-paths.js";
import { listWorkflowTools } from "../dist/workflow-tools.js";
import { SkillService } from "../dist/skills.js";
import { ChannelService } from "../dist/channels/service.js";
import { DaemonLogger } from "../dist/logger.js";
import { BindingStore } from "../dist/bindings.js";
import { DeviceCredentialStore } from "../dist/auth.js";

const dirs: string[] = [];

after(async () => {
  for (const d of dirs.splice(0)) {
    await rm(d, { recursive: true, force: true }).catch(() => undefined);
  }
});

async function freshService() {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-websearch-"));
  dirs.push(stateDir);
  const svc = new WebSearchService(homePaths(stateDir));
  await svc.load();
  return svc;
}

test("V-OUT-6: default DuckDuckGo is ready without a key", async () => {
  const svc = await freshService();
  const pub = await svc.getPublicConfig();
  assert.equal(pub.enabled, true);
  assert.equal(pub.provider, "duckduckgo");
  assert.equal(pub.ready, true);
  assert.equal(pub.hasApiKey, false);
});

test("V-OUT-6: Brave/Tavily without key unavailable when fallback none", async () => {
  const svc = await freshService();
  await svc.setConfig({ provider: "brave", fallback: "none" });
  let pub = await svc.getPublicConfig();
  assert.equal(pub.ready, false);
  assert.match(pub.unavailableReason ?? "", /Brave/i);

  await svc.setConfig({ provider: "tavily", apiKey: "tvly-test", fallback: "none" });
  pub = await svc.getPublicConfig();
  assert.equal(pub.ready, true);
  assert.equal(pub.hasApiKey, true);
  assert.equal(pub.provider, "tavily");
});

test("V-OUT-6: Brave without key not ready until headless SERP when fallback browser", async () => {
  const { __setEngineReadinessForTests, __resetEngineReadinessForTests } = await import(
    "../dist/engine-auto.js"
  );
  __setEngineReadinessForTests({ obscuraReady: false, chromiumReady: false });
  const svc = await freshService();
  await svc.setConfig({ provider: "brave" });
  assert.equal((await svc.catalogReadyInfo()).ok, false);
  assert.equal((await svc.getPublicConfig()).fallback, "browser");
  __setEngineReadinessForTests({ obscuraReady: true, chromiumReady: false });
  assert.equal((await svc.catalogReadyInfo()).ok, true);
  __resetEngineReadinessForTests();
});

test("V-OUT-6: disabled → unavailable", async () => {
  const svc = await freshService();
  await svc.setConfig({ enabled: false });
  assert.equal((await svc.catalogReadyInfo()).ok, false);
});

test("V-OUT-6: parseDuckDuckGoHtml extracts result links", () => {
  const html = `
    <a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fpage">Example Title</a>
    <a class="result__snippet">A short description here.</a>
    <a class="result__a" href="https://other.example/path">Other</a>
  `;
  const hits = parseDuckDuckGoHtml(html, 5);
  assert.equal(hits.length, 2);
  assert.equal(hits[0]!.url, "https://example.com/page");
  assert.equal(hits[0]!.title, "Example Title");
});

test("V-OUT-6: Brave mock fetch returns normalized rows", async () => {
  const svc = await freshService();
  await svc.setConfig({ provider: "brave", apiKey: "brave-key" });
  svc.fetchImpl = (async () =>
    new Response(
      JSON.stringify({
        web: {
          results: [
            { title: "One", url: "https://a.example/", description: "d1" },
            { title: "Two", url: "https://b.example/", description: "d2" },
          ],
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as typeof fetch;
  const out = JSON.parse(await svc.runSearch({ query: "hello", count: 5 })) as {
    provider: string;
    results: Array<{ title: string; url: string }>;
  };
  assert.equal(out.provider, "brave");
  assert.equal(out.results.length, 2);
  assert.equal(out.results[0]!.url, "https://a.example/");
});

test("V-OUT-6: result JSON is capped", async () => {
  const svc = await freshService();
  await svc.setConfig({ provider: "brave", apiKey: "k" });
  const big = "x".repeat(8000);
  svc.fetchImpl = (async () =>
    new Response(
      JSON.stringify({
        web: {
          results: Array.from({ length: 20 }, (_, i) => ({
            title: `T${i}`,
            url: `https://example.com/${i}`,
            description: big,
          })),
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as typeof fetch;
  const text = await svc.runSearch({ query: "q", count: 10 });
  assert.ok(text.length <= WEB_SEARCH_RESULT_JSON_MAX);
  const parsed = JSON.parse(text) as { error?: string; results: unknown[] };
  assert.ok(parsed.results.length < 10);
  assert.match(parsed.error ?? "", /truncat/i);
});

test("V-OUT-6: catalogue marks web_search available for default DDG", async () => {
  const { __setEngineReadinessForTests, __resetEngineReadinessForTests } = await import(
    "../dist/engine-auto.js"
  );
  __setEngineReadinessForTests({ obscuraReady: true, chromiumReady: false });
  const svc = await freshService();
  const stateDir = dirs[dirs.length - 1]!;
  const logger = new DaemonLogger();
  const devices = new DeviceCredentialStore();
  const bindings = new BindingStore(stateDir, devices);
  const channels = new ChannelService({ stateDir, bindings, logger });
  const skills = new SkillService(homePaths(stateDir));
  const tools = await listWorkflowTools({ skills, channels, webSearch: svc });
  const row = tools.find((t) => t.name === "web_search");
  assert.ok(row);
  assert.equal(row!.available, true);
  assert.equal(row!.risk, "network");
  __resetEngineReadinessForTests();
});

test("V-OUT-7: zh locale skips DuckDuckGo when browser fallback on", async () => {
  const { __setEngineReadinessForTests } = await import("../dist/engine-auto.js");
  __setEngineReadinessForTests({ obscuraReady: true, chromiumReady: false });
  const { __resetBrowserSerpGatesForTests } = await import(
    "../dist/web-search-browser.js"
  );
  __resetBrowserSerpGatesForTests();
  const svc = await freshService();
  await svc.setConfig({ fallback: "browser" });
  let ddgCalls = 0;
  svc.fetchImpl = (async (url) => {
    if (String(url).includes("duckduckgo.com")) {
      ddgCalls++;
    }
    return new Response("<html></html>", { status: 200 });
  }) as typeof fetch;
  await svc.runSearch(
    { query: "weather today" },
    {
      locale: "zh-CN",
      authorizeBrowserFallback: async () => true,
      browserFetchHtml: async (url) => {
        if (url.includes("baidu.com")) {
          return `<div class="c-container result" mu="https://wx.example/"><h3><a href="#">Wx</a></h3></div>`;
        }
        return "";
      },
    },
  );
  assert.equal(ddgCalls, 0);
  __setEngineReadinessForTests(null);
});

test("V-OUT-7: DuckDuckGo timeout then browser SERP fallback (plain HTTP)", async () => {
  const { __setEngineReadinessForTests } = await import("../dist/engine-auto.js");
  __setEngineReadinessForTests({ obscuraReady: true, chromiumReady: false });
  const { __resetBrowserSerpGatesForTests } = await import(
    "../dist/web-search-browser.js"
  );
  __resetBrowserSerpGatesForTests();
  const svc = await freshService();
  await svc.setConfig({ fallback: "browser" });
  svc.fetchImpl = (async (url, init) => {
    if (String(url).includes("duckduckgo.com")) {
      const signal = init?.signal;
      return await new Promise((_res, rej) => {
        const onAbort = () => rej(new DOMException("aborted", "AbortError"));
        if (signal?.aborted) onAbort();
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  const baiduHtml = `<div class="c-container result" mu="https://film.example/"><h3><a href="https://film.example/">Movie</a></h3></div>`;
  const out = JSON.parse(
    await svc.runSearch(
      { query: "最近好看的电影" },
      {
        authorizeBrowserFallback: async () => true,
        browserFetchHtml: async (url) => {
          if (url.includes("baidu.com")) return baiduHtml;
          return "";
        },
      },
    ),
  ) as { fallback?: string; results: Array<{ url: string }> };
  assert.equal(out.fallback, "browser");
  assert.equal(out.results[0]?.url, "https://film.example/");
  __setEngineReadinessForTests(null);
});

test("zh query without headless: browser fallback soft-fails runSearch (no plain Baidu)", async () => {
  const { __setEngineReadinessForTests, __resetEngineReadinessForTests } = await import(
    "../dist/engine-auto.js",
  );
  __setEngineReadinessForTests({ obscuraReady: false, chromiumReady: false });
  const { __resetBrowserSerpGatesForTests } = await import(
    "../dist/web-search-browser.js",
  );
  __resetBrowserSerpGatesForTests();
  const svc = await freshService();
  await svc.setConfig({ fallback: "browser" });
  const out = JSON.parse(
    await svc.runSearch(
      { query: "最近好看的电影" },
      { locale: "zh-CN", authorizeBrowserFallback: async () => true },
    ),
  ) as { results: unknown[]; error?: string; fallback?: string };
  assert.equal(out.results.length, 0);
  assert.equal(out.fallback, "browser");
  assert.match(out.error ?? "", /runtime_missing|Browser SERP needs|parse_empty/i);
  __resetEngineReadinessForTests();
});

test("V-OUT-6: catalogue unavailable when Brave has no key and fallback none", async () => {
  const svc = await freshService();
  await svc.setConfig({ provider: "brave", fallback: "none" });
  const stateDir = dirs[dirs.length - 1]!;
  const logger = new DaemonLogger();
  const devices = new DeviceCredentialStore();
  const bindings = new BindingStore(stateDir, devices);
  const channels = new ChannelService({ stateDir, bindings, logger });
  const skills = new SkillService(homePaths(stateDir));
  const tools = await listWorkflowTools({ skills, channels, webSearch: svc });
  const row = tools.find((t) => t.name === "web_search");
  assert.equal(row?.available, false);
});
