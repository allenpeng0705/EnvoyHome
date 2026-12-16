/**
 * End-to-end web_search workflows — DDG skip, headless gate, CJK engine order, launch hints.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSearchService } from "../dist/web-search.js";
import { homePaths } from "../dist/home-paths.js";
import { __resetBrowserSerpGatesForTests } from "../dist/web-search-browser.js";
import {
  __resetEngineReadinessForTests,
  __setEngineReadinessForTests,
} from "../dist/engine-auto.js";
import {
  readLaunchPreference,
  writeLaunchPreference,
} from "../dist/local-engine/launch-preference.js";
import { summarizeWebGrounding } from "../dist/web-grounding.js";

const dirs: string[] = [];

after(async () => {
  __resetEngineReadinessForTests();
  __resetBrowserSerpGatesForTests();
  for (const d of dirs.splice(0)) {
    await rm(d, { recursive: true, force: true }).catch(() => undefined);
  }
});

async function freshService() {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-wf-"));
  dirs.push(stateDir);
  const svc = new WebSearchService(homePaths(stateDir));
  await svc.load();
  return { svc, paths: homePaths(stateDir) };
}

test("zh locale without headless: browser fallback soft-fails runSearch", async () => {
  __setEngineReadinessForTests({ obscuraReady: false, chromiumReady: false });
  __resetBrowserSerpGatesForTests();
  const { svc } = await freshService();
  await svc.setConfig({ fallback: "browser" });
  assert.equal((await svc.catalogReadyInfo()).ok, true);
  const out = JSON.parse(
    await svc.runSearch(
      { query: "天气" },
      { locale: "zh-CN", authorizeBrowserFallback: async () => true },
    ),
  ) as { results: unknown[]; error?: string; fallback?: string };
  assert.equal(out.results.length, 0);
  assert.equal(out.fallback, "browser");
  assert.match(out.error ?? "", /runtime_missing|Browser SERP needs|parse_empty/i);
});

test("zh locale without headless: DDG hits skip browser entirely", async () => {
  __setEngineReadinessForTests({ obscuraReady: false, chromiumReady: false });
  __resetBrowserSerpGatesForTests();
  const { svc } = await freshService();
  await svc.setConfig({ fallback: "none" });
  let browserLeg = 0;
  svc.fetchImpl = (async (url) => {
    if (String(url).includes("duckduckgo.com")) {
      return new Response(
        `<a class="result__a" href="https://wx.example/">Wx</a>`,
        { status: 200 },
      );
    }
    if (String(url).includes("bing.com") || String(url).includes("baidu.com")) {
      browserLeg++;
    }
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  const out = JSON.parse(
    await svc.runSearch({ query: "天气" }, { locale: "zh-CN" }),
  ) as { results: Array<{ url: string }>; fallback?: string; code?: string };
  assert.equal(browserLeg, 0);
  assert.equal(out.results.length, 1);
  assert.equal(out.results[0]?.url, "https://wx.example/");
  assert.equal(out.fallback, "none");
});

test("CJK + headless ready: skips DDG, uses Baidu via inject", async () => {
  __setEngineReadinessForTests({ obscuraReady: true, chromiumReady: false });
  __resetBrowserSerpGatesForTests();
  const { svc } = await freshService();
  await svc.setConfig({ fallback: "browser" });
  let ddgCalls = 0;
  svc.fetchImpl = (async (url) => {
    if (String(url).includes("duckduckgo.com")) ddgCalls++;
    return new Response("", { status: 200 });
  }) as typeof fetch;
  const out = JSON.parse(
    await svc.runSearch(
      { query: "最近电影" },
      {
        authorizeBrowserFallback: async () => true,
        browserFetchHtml: async (url) => {
          if (url.includes("baidu.com")) {
            return `<div class="c-container result" mu="https://film.example/"><h3><a href="#">F</a></h3></div>`;
          }
          return "";
        },
      },
    ),
  ) as { engine?: string; results: Array<{ url: string }> };
  assert.equal(ddgCalls, 0);
  assert.equal(out.engine, "baidu");
  assert.equal(out.results[0]?.url, "https://film.example/");
});

test("obscura downloading → catalogue not ready; runSearch refused", async () => {
  __setEngineReadinessForTests({ obscuraReady: false, chromiumReady: false });
  __resetBrowserSerpGatesForTests();
  const { svc } = await freshService();
  svc.wireObscuraInstallStatus(() => ({
    obscuraRuntime: "downloading",
    obscuraInstallHint: "wait",
    whyText: "",
    autoInstall: { attempted: false, declined: false, enabled: true },
  }));
  await svc.setConfig({ provider: "browser", fallback: "none" });
  assert.equal((await svc.catalogReadyInfo()).ok, false);
  await assert.rejects(
    () => svc.runSearch({ query: "movies" }, { authorizeBrowserFallback: async () => true }),
    /tool_unavailable/,
  );
});

test("browser provider + no headless → runSearch refused (no plain SERP)", async () => {
  __setEngineReadinessForTests({ obscuraReady: false, chromiumReady: false });
  __resetBrowserSerpGatesForTests();
  const { svc } = await freshService();
  await svc.setConfig({ provider: "browser", fallback: "none" });
  await assert.rejects(
    () => svc.runSearch({ query: "test" }, { authorizeBrowserFallback: async () => true }),
    /tool_unavailable/,
  );
});

test("launch preference + web grounding round-trip", async () => {
  const { paths } = await freshService();
  await writeLaunchPreference(paths, "cloud");
  assert.equal(await readLaunchPreference(paths), "cloud");
  await writeLaunchPreference(paths, "local");
  const g = summarizeWebGrounding([
    {
      name: "web_search",
      args: { query: "x" },
      ok: true,
      resultText: JSON.stringify({
        provider: "browser",
        engine: "bing",
        results: [{ title: "T", url: "https://a.example/", description: "" }],
      }),
    },
  ]);
  assert.equal(g.source, "web_search");
  assert.equal(g.hitCount, 1);
  assert.equal(g.urls?.[0], "https://a.example/");
});

test("public config: DDG+browser fallback ready without headless (primary OK)", async () => {
  __setEngineReadinessForTests({ obscuraReady: false, chromiumReady: false });
  const { svc } = await freshService();
  const pub = await svc.getPublicConfig();
  assert.equal(pub.provider, "duckduckgo");
  assert.equal(pub.ready, true);
  assert.equal(pub.unavailableReason, undefined);

  await svc.setConfig({ provider: "browser", fallback: "none" });
  const pubBrowser = await svc.getPublicConfig();
  assert.equal(pubBrowser.ready, false);
});

test("public config: DDG without browser fallback stays ready without headless", async () => {
  __setEngineReadinessForTests({ obscuraReady: false, chromiumReady: false });
  const { svc } = await freshService();
  await svc.setConfig({ fallback: "none" });
  const pub = await svc.getPublicConfig();
  assert.equal(pub.ready, true);
});