// V-OUT-7 — browser SERP fallback (Design §9.5f.1).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSearchService } from "../dist/web-search.js";
import {
  __resetBrowserSerpGatesForTests,
  parseBingSerpHtml,
  parseGoogleSerpHtml,
  parseBaiduSerpHtml,
  looksLikeCaptchaOrBlock,
  runBrowserSerpFallback,
  serpUrl,
  browserSerpLegBudgetMs,
  OBSCURA_SERP_TIMEOUT_MS,
  OBSCURA_SERP_TIMEOUT_WINDOWS_MS,
  BROWSER_SERP_TIMEOUT_MS,
} from "../dist/web-search-browser.js";
import { homePaths } from "../dist/home-paths.js";
import { collectDoctorIssues } from "../dist/doctor/index.js";
import { defaultConfig } from "../dist/index.js";
import { AccountStore } from "../dist/accounts.js";
import { BindingStore } from "../dist/bindings.js";
import { DeviceCredentialStore } from "../dist/auth.js";
import { ChannelService } from "../dist/channels/service.js";
import { DaemonLogger } from "../dist/logger.js";

const dirs: string[] = [];

after(async () => {
  for (const d of dirs.splice(0)) {
    await rm(d, { recursive: true, force: true }).catch(() => undefined);
  }
});

async function freshService() {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-websearch-br-"));
  dirs.push(stateDir);
  const svc = new WebSearchService(homePaths(stateDir));
  await svc.load();
  return { svc, stateDir };
}

test("V-OUT-7: default fallback is browser; public config exposes runtime fields", async () => {
  const { svc } = await freshService();
  const pub = await svc.getPublicConfig();
  assert.equal(pub.fallback, "browser");
  assert.equal(pub.researchEnabled, false);
  assert.equal(pub.digDepth, 3);
  assert.equal(pub.unattendedBrowser, false);
  assert.deepEqual(pub.browserEngines, ["bing", "google", "baidu"]);
  assert.ok(pub.browserRuntime === "ready" || pub.browserRuntime === "missing");
  assert.match(pub.browserInstallHint, /install chromium/);
  assert.doesNotMatch(pub.browserInstallHint, /npm install playwright/);
  // Prefer the daemon-local Playwright CLI (version-matched; works without npx).
  assert.match(pub.browserInstallHint, /(npx playwright|node .+playwright.+cli\.js) install chromium/);
});

test("V-OUT-7 / packaging: browserInstallHint prefers local Playwright CLI", async () => {
  const { browserInstallHint, resolveLocalPlaywrightCli } = await import(
    "../dist/web-search-browser.js"
  );
  const cli = resolveLocalPlaywrightCli();
  assert.ok(cli, "playwright driver should resolve in the daemon workspace");
  assert.match(cli, /playwright[/\\]cli\.js$/);
  const hint = browserInstallHint();
  assert.match(hint, /node .+cli\.js install chromium/);
  assert.doesNotMatch(hint, /^npx /);
});

test("V-OUT-7: no API key + browser fallback → SERP without calling primary API", async () => {
  __resetBrowserSerpGatesForTests();
  const { svc } = await freshService();
  await svc.setConfig({
    provider: "brave",
    fallback: "browser",
    browserEngines: ["bing"],
    apiKey: null,
  });
  let apiCalls = 0;
  svc.fetchImpl = (async () => {
    apiCalls++;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  const out = JSON.parse(
    await svc.runSearch(
      { query: "EnvoyHome" },
      {
        origin: "attended",
        authorizeBrowserFallback: async () => true,
        browserFetchHtml: async (url) => {
          assert.match(url, /bing\.com\/search/);
          return `<li class="b_algo"><h2><a href="https://hit.example/eh">EnvoyHome</a></h2><div class="b_caption"><p>Home agent</p></div></li>`;
        },
      },
    ),
  ) as {
    provider: string;
    fallback?: string;
    engine?: string;
    results: Array<{ title: string; url: string }>;
  };
  assert.equal(apiCalls, 0);
  assert.equal(out.provider, "brave");
  assert.equal(out.fallback, "browser");
  assert.equal(out.engine, "bing");
  assert.equal(out.results[0]?.url, "https://hit.example/eh");
});

test("V-OUT-7: browserSerpLegBudgetMs — Obscura longer than Chromium (Windows longest)", () => {
  assert.equal(browserSerpLegBudgetMs("chromium"), BROWSER_SERP_TIMEOUT_MS);
  assert.equal(browserSerpLegBudgetMs("obscura"), OBSCURA_SERP_TIMEOUT_MS);
  if (process.platform === "win32") {
    assert.equal(browserSerpLegBudgetMs("obscura"), OBSCURA_SERP_TIMEOUT_WINDOWS_MS);
  }
});

test("V-OUT-7: serpUrl is fixed Bing/Google/Baidu templates only", () => {
  assert.equal(
    serpUrl("bing", "hello world"),
    "https://www.bing.com/search?q=hello%20world",
  );
  assert.equal(
    serpUrl("google", "a&b"),
    "https://www.google.com/search?q=a%26b&hl=en",
  );
  assert.equal(
    serpUrl("baidu", "EnvoyHome"),
    "https://www.baidu.com/s?wd=EnvoyHome",
  );
});

test("V-OUT-7: parseBingSerpHtml extracts organic hits", () => {
  const html = `
    <li class="b_algo">
      <h2><a href="https://example.com/one">One Title</a></h2>
      <div class="b_caption"><p>Snippet one</p></div>
    </li>
    <li class="b_algo">
      <h2><a href="https://example.com/two">Two</a></h2>
    </li>
  `;
  const hits = parseBingSerpHtml(html, 5);
  assert.equal(hits.length, 2);
  assert.equal(hits[0]!.url, "https://example.com/one");
  assert.equal(hits[0]!.title, "One Title");
  assert.match(hits[0]!.description, /Snippet/);
});

test("V-OUT-7: parseGoogleSerpHtml extracts organic hits", () => {
  const html = `
    <div class="g">
      <a href="https://news.example/story"><h3>Story</h3></a>
      <div data-sncf="1">About the story</div>
    </div>
    <div class="g">
      <a href="/url?q=https%3A%2F%2Fother.example%2Fx&sa=U"><h3>Other</h3></a>
    </div>
  `;
  const hits = parseGoogleSerpHtml(html, 5);
  assert.ok(hits.length >= 1);
  assert.equal(hits[0]!.url, "https://news.example/story");
});

test("V-OUT-7: parseBaiduSerpHtml prefers mu= real URLs", () => {
  const html = `
    <div class="result c-container" mu="https://example.com/envoyhome">
      <h3 class="t"><a href="https://www.baidu.com/link?url=abc">EnvoyHome 主页</a></h3>
      <div class="c-abstract">家庭智能体</div>
    </div>
    <div class="result c-container" mu="https://news.example/baidu-hit">
      <h3 class="t"><a href="https://www.baidu.com/link?url=def">另一条</a></h3>
    </div>
  `;
  const hits = parseBaiduSerpHtml(html, 5);
  assert.equal(hits.length, 2);
  assert.equal(hits[0]!.url, "https://example.com/envoyhome");
  assert.match(hits[0]!.title, /EnvoyHome/);
  assert.match(hits[0]!.description, /家庭/);
  assert.equal(hits[1]!.url, "https://news.example/baidu-hit");
});

test("V-OUT-7: setConfig accepts baidu in browserEngines", async () => {
  const { svc } = await freshService();
  await svc.setConfig({
    fallback: "browser",
    browserEngines: ["baidu", "bing", "google"],
  });
  const pub = await svc.getPublicConfig();
  assert.deepEqual(pub.browserEngines, ["baidu", "bing", "google"]);
});

test("V-OUT-7: provider browser searches SERP directly (no DDG)", async () => {
  __resetBrowserSerpGatesForTests();
  const { svc } = await freshService();
  await svc.setConfig({
    provider: "browser",
    browserEngines: ["google", "bing"],
  });
  let ddgCalls = 0;
  svc.fetchImpl = (async () => {
    ddgCalls++;
    return new Response("should-not-run", { status: 200 });
  }) as typeof fetch;
  let modeSeen: string | undefined;
  const out = JSON.parse(
    await svc.runSearch(
      { query: "EnvoyHome" },
      {
        origin: "attended",
        authorizeBrowserFallback: async ({ mode }) => {
          modeSeen = mode;
          return true;
        },
        browserFetchHtml: async (url) => {
          assert.match(url, /google\.com\/search|bing\.com\/search/);
          if (url.includes("google.com")) {
            return `<div class="g"><a href="https://envoyhome.example/"><h3>EnvoyHome</h3></a></div>`;
          }
          return "";
        },
      },
    ),
  ) as {
    provider: string;
    fallback?: string;
    engine?: string;
    results: Array<{ url: string }>;
  };
  assert.equal(ddgCalls, 0);
  assert.equal(modeSeen, "primary");
  assert.equal(out.provider, "browser");
  assert.equal(out.fallback, "none");
  assert.equal(out.engine, "google");
  assert.equal(out.results[0]?.url, "https://envoyhome.example/");
});

test("V-OUT-7: captcha/block detection", () => {
  assert.equal(looksLikeCaptchaOrBlock("<html>unusual traffic from your computer</html>"), true);
  assert.equal(looksLikeCaptchaOrBlock("<html>百度安全验证</html>"), true);
  assert.equal(looksLikeCaptchaOrBlock("<html><li class=b_algo>ok</li></html>"), false);
});

test("V-OUT-7: fallback off leaves primary error; no browser call", async () => {
  const { svc } = await freshService();
  await svc.setConfig({ fallback: "none" });
  let browserCalls = 0;
  svc.fetchImpl = (async () =>
    new Response("<html></html>", { status: 200 })) as typeof fetch;
  const out = JSON.parse(
    await svc.runSearch(
      { query: "q" },
      {
        authorizeBrowserFallback: async () => {
          browserCalls++;
          return true;
        },
        browserFetchHtml: async () => {
          browserCalls++;
          return "";
        },
      },
    ),
  ) as { fallback?: string; results: unknown[] };
  assert.equal(out.fallback, "none");
  assert.equal(browserCalls, 0);
  assert.equal(out.results.length, 0);
});

test("V-OUT-7: CJK query → Baidu before Bing on browser fallback", async () => {
  const { __setEngineReadinessForTests } = await import("../dist/engine-auto.js");
  __setEngineReadinessForTests({ obscuraReady: true, chromiumReady: false });
  __resetBrowserSerpGatesForTests();
  const { svc } = await freshService();
  await svc.setConfig({ fallback: "browser", browserEngines: ["bing", "google"] });
  const order: string[] = [];
  const out = JSON.parse(
    await svc.runSearch(
      { query: "最近好看的电影" },
      {
        origin: "attended",
        authorizeBrowserFallback: async () => true,
        browserFetchHtml: async (url) => {
          order.push(url);
          if (url.includes("baidu.com")) {
            return `<div class="c-container result" mu="https://movie.example/"><h3><a href="https://movie.example/">Film</a></h3></div>`;
          }
          return "";
        },
      },
    ),
  ) as { fallback?: string; engine?: string; results: Array<{ url: string }> };
  assert.equal(out.fallback, "browser");
  assert.equal(out.engine, "baidu");
  assert.ok(order[0]?.includes("baidu.com"));
  assert.equal(out.results[0]?.url, "https://movie.example/");
  __setEngineReadinessForTests(null);
});

test("V-OUT-7: empty primary → Bing before Google when fallback browser", async () => {
  __resetBrowserSerpGatesForTests();
  const { svc } = await freshService();
  await svc.setConfig({ fallback: "browser" });
  svc.fetchImpl = (async () =>
    new Response("<html></html>", { status: 200 })) as typeof fetch;
  const order: string[] = [];
  let asks = 0;
  const out = JSON.parse(
    await svc.runSearch(
      { query: "find me" },
      {
        origin: "attended",
        authorizeBrowserFallback: async () => {
          asks++;
          return true;
        },
        browserFetchHtml: async (url) => {
          order.push(url);
          if (url.includes("bing.com")) {
            return `<li class="b_algo"><h2><a href="https://hit.example/">Hit</a></h2></li>`;
          }
          return `<div class="g"><a href="https://g.example/"><h3>G</h3></a></div>`;
        },
      },
    ),
  ) as {
    provider: string;
    fallback?: string;
    engine?: string;
    results: Array<{ url: string }>;
  };
  assert.equal(asks, 1);
  assert.equal(out.provider, "duckduckgo");
  assert.equal(out.fallback, "browser");
  assert.equal(out.engine, "bing");
  assert.equal(out.results[0]!.url, "https://hit.example/");
  assert.ok(order[0]?.includes("bing.com"));
  assert.equal(order.length, 1); // stop after Bing hit
});

test("V-OUT-7: Bing empty → Google; deny ask skips browser", async () => {
  __resetBrowserSerpGatesForTests();
  const { svc } = await freshService();
  await svc.setConfig({ fallback: "browser" });
  svc.fetchImpl = (async () =>
    new Response("<html></html>", { status: 200 })) as typeof fetch;

  const denied = JSON.parse(
    await svc.runSearch(
      { query: "q" },
      {
        authorizeBrowserFallback: async () => false,
        browserFetchHtml: async () => {
          throw new Error("should not run");
        },
      },
    ),
  ) as { error?: string; fallback?: string };
  assert.equal(denied.fallback, "none");
  assert.match(denied.error ?? "", /denied/i);

  __resetBrowserSerpGatesForTests();
  const order: string[] = [];
  const out = JSON.parse(
    await svc.runSearch(
      { query: "q" },
      {
        authorizeBrowserFallback: async () => true,
        browserFetchHtml: async (url) => {
          order.push(url);
          if (url.includes("bing.com")) return "<html>no results</html>";
          return `<div class="g"><a href="https://g.example/x"><h3>G</h3></a></div>`;
        },
      },
    ),
  ) as { engine?: string; results: Array<{ url: string }> };
  assert.ok(order[0]?.includes("bing.com"));
  assert.ok(order[1]?.includes("google.com"));
  assert.equal(out.engine, "google");
  assert.equal(out.results[0]!.url, "https://g.example/x");
});

test("V-OUT-7: unattended without unattendedBrowser skips fallback", async () => {
  __resetBrowserSerpGatesForTests();
  const { svc } = await freshService();
  await svc.setConfig({ fallback: "browser", unattendedBrowser: false });
  svc.fetchImpl = (async () =>
    new Response("<html></html>", { status: 200 })) as typeof fetch;
  let browser = 0;
  const out = JSON.parse(
    await svc.runSearch(
      { query: "q" },
      {
        origin: "unattended",
        authorizeBrowserFallback: async () => true,
        browserFetchHtml: async () => {
          browser++;
          return "";
        },
      },
    ),
  ) as { error?: string; fallback?: string };
  assert.equal(browser, 0);
  assert.equal(out.fallback, "none");
  assert.match(out.error ?? "", /unattendedBrowser/i);
});

test("V-OUT-7: rate / busy gates", async () => {
  __resetBrowserSerpGatesForTests();
  let t = 1_000_000;
  const html =
    `<li class="b_algo"><h2><a href="https://a.example/">A</a></h2></li>`;
  const first = await runBrowserSerpFallback({
    query: "q",
    count: 3,
    engines: ["bing"],
    fetchHtml: async () => html,
    now: () => t,
  });
  assert.equal(first.results.length, 1);
  const second = await runBrowserSerpFallback({
    query: "q",
    count: 3,
    engines: ["bing"],
    fetchHtml: async () => html,
    now: () => t + 1000,
  });
  assert.equal(second.code, "browser_rate_limited");
  t += 11_000;
  const third = await runBrowserSerpFallback({
    query: "q",
    count: 3,
    engines: ["bing"],
    fetchHtml: async () => html,
    now: () => t,
  });
  assert.equal(third.results.length, 1);
});

test("V-OUT-7: attended waits SERP spacing (back-to-back household search)", async () => {
  __resetBrowserSerpGatesForTests();
  let t = 6_000_000;
  const html =
    `<li class="b_algo"><h2><a href="https://attended.example/">A</a></h2></li>`;
  const first = await runBrowserSerpFallback({
    query: "q",
    count: 3,
    engines: ["bing"],
    fetchHtml: async () => html,
    now: () => t,
    waitSerpRateLimit: true,
  });
  assert.equal(first.results.length, 1);
  t += 1000;
  let polls = 0;
  const nowAdvancing = () => {
    polls += 1;
    if (polls > 5) t = 6_000_000 + 11_000;
    return t;
  };
  const second = await runBrowserSerpFallback({
    query: "q2",
    count: 3,
    engines: ["bing"],
    fetchHtml: async () => html,
    now: nowAdvancing,
    waitSerpRateLimit: true,
  });
  assert.equal(second.results.length, 1);
  assert.ok(polls > 5, "should poll until spacing window elapses");
});

test("V-OUT-7: empty attempt allows immediate retry (rate limit only after hits)", async () => {
  __resetBrowserSerpGatesForTests();
  let t = 2_000_000;
  const html =
    `<li class="b_algo"><h2><a href="https://retry.example/">R</a></h2></li>`;
  const empty = await runBrowserSerpFallback({
    query: "q",
    count: 3,
    engines: ["bing"],
    fetchHtml: async () => "<html>no hits</html>",
    now: () => t,
  });
  assert.equal(empty.results.length, 0);
  const retry = await runBrowserSerpFallback({
    query: "q2",
    count: 3,
    engines: ["bing"],
    fetchHtml: async () => html,
    now: () => t + 500,
  });
  assert.equal(retry.results.length, 1);
});

test("V-OUT-7: browser fallback error does not stack primary_timeout after leg ran", async () => {
  __resetBrowserSerpGatesForTests();
  const { svc } = await freshService();
  await svc.setConfig({ fallback: "browser" });
  svc.fetchImpl = (async () => {
    throw Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
  }) as typeof fetch;
  const out = JSON.parse(
    await svc.runSearch(
      { query: "q" },
      {
        origin: "attended",
        authorizeBrowserFallback: async () => true,
        browserFetchHtml: async () => "<html>no hits</html>",
      },
    ),
  ) as { error?: string; fallback?: string };
  assert.equal(out.fallback, "browser");
  assert.ok(out.error);
  assert.doesNotMatch(out.error ?? "", /primary_timeout|aborted/i);
});

test("V-OUT-7: attended without approval hook still runs browser SERP", async () => {
  __resetBrowserSerpGatesForTests();
  const { svc } = await freshService();
  await svc.setConfig({ fallback: "browser" });
  svc.fetchImpl = (async () =>
    new Response("<html></html>", { status: 200 })) as typeof fetch;
  let browser = 0;
  const out = JSON.parse(
    await svc.runSearch(
      { query: "q" },
      {
        origin: "attended",
        browserFetchHtml: async () => {
          browser++;
          return `<li class="b_algo"><h2><a href="https://x.example/">X</a></h2></li>`;
        },
      },
    ),
  ) as {
    error?: string;
    fallback?: string;
    results: Array<{ url: string }>;
  };
  assert.equal(browser, 1);
  assert.equal(out.fallback, "browser");
  assert.equal(out.results[0]?.url, "https://x.example/");
});

test("V-OUT-7/34: Doctor warns when fallback on and no SERP engine ready", async () => {
  const { svc, stateDir } = await freshService();
  await svc.setConfig({ fallback: "browser", serpBrowserEngine: "auto" });
  const pub = await svc.getPublicConfig();
  if (pub.browserRuntime === "ready" || pub.obscuraRuntime === "ready") {
    // Host already has Obscura or Chromium — Stage E auto is fine; soft-skip.
    return;
  }
  const devices = new DeviceCredentialStore();
  const bindings = new BindingStore(stateDir, devices);
  const channels = new ChannelService({
    stateDir,
    bindings,
    logger: new DaemonLogger(),
  });
  const accounts = new AccountStore(stateDir);
  const issues = await collectDoctorIssues({
    config: defaultConfig({ stateDir }),
    accounts,
    bindings,
    channels,
    webSearch: svc,
  });
  assert.ok(issues.some((i) => i.id === "websearch.browser_runtime_missing"));
});
