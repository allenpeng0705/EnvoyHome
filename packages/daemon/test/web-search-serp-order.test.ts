import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isCjkQuery,
  orderSerpEnginesForQuery,
  shouldSkipDuckDuckGoPrimary,
} from "../dist/web-search-serp-order.js";

test("CJK query orders Baidu before Bing/Google", () => {
  assert.equal(isCjkQuery("最近有什么好看的电影"), true);
  const ordered = orderSerpEnginesForQuery("电影", ["bing", "google"]);
  assert.deepEqual(ordered, ["baidu", "bing", "google"]);
});

test("Latin query keeps Bing before Google (V-OUT-7)", () => {
  const ordered = orderSerpEnginesForQuery("movies", ["bing", "google", "baidu"]);
  assert.deepEqual(ordered, ["bing", "google", "baidu"]);
});

test("skip DuckDuckGo primary for CJK when browser fallback + headless ready", () => {
  assert.equal(
    shouldSkipDuckDuckGoPrimary({
      provider: "duckduckgo",
      fallback: "browser",
      query: "好看的电影",
      headlessSerpReady: true,
    }),
    true,
  );
  assert.equal(
    shouldSkipDuckDuckGoPrimary({
      provider: "duckduckgo",
      fallback: "browser",
      query: "好看的电影",
      headlessSerpReady: false,
    }),
    false,
  );
  assert.equal(
    shouldSkipDuckDuckGoPrimary({
      provider: "duckduckgo",
      fallback: "browser",
      query: "movies",
      locale: "en-US",
      headlessSerpReady: true,
    }),
    false,
  );
  assert.equal(
    shouldSkipDuckDuckGoPrimary({
      provider: "duckduckgo",
      fallback: "browser",
      query: "weather",
      locale: "zh-CN",
      headlessSerpReady: true,
    }),
    true,
  );
  assert.equal(
    shouldSkipDuckDuckGoPrimary({
      provider: "duckduckgo",
      fallback: "none",
      query: "电影",
    }),
    false,
  );
});

test("runBrowserSerp plain path: fetchSerpHtmlPlain follows on-allowlist redirects", async () => {
  const { fetchSerpHtmlPlain } = await import("../dist/web-search-browser.js");
  let calls = 0;
  const html = await fetchSerpHtmlPlain(
    "https://www.bing.com/search?q=test",
    5000,
    async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("", {
          status: 302,
          headers: { Location: "https://www.bing.com/landing" },
        });
      }
      return new Response("<html><body>ok</body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    },
  );
  assert.match(html, /ok/);
  assert.equal(calls, 2);
});

test("fetchSerpHtmlPlain refuses redirect off SERP allowlist", async () => {
  const { fetchSerpHtmlPlain } = await import("../dist/web-search-browser.js");
  await assert.rejects(
    () =>
      fetchSerpHtmlPlain(
        "https://www.bing.com/search?q=x",
        5000,
        async () =>
          new Response("", {
            status: 302,
            headers: { Location: "https://example.com/capture" },
          }),
      ),
    /ssrf_refused|SERP host refused/,
  );
});

test("fetchSerpHtmlPlain refuses private redirect target", async () => {
  const { fetchSerpHtmlPlain } = await import("../dist/web-search-browser.js");
  await assert.rejects(
    () =>
      fetchSerpHtmlPlain(
        "https://www.google.com/search?q=x",
        5000,
        async () =>
          new Response("", {
            status: 302,
            headers: { Location: "https://127.0.0.1/internal" },
          }),
      ),
    /refused|ssrf|unsafe/i,
  );
});