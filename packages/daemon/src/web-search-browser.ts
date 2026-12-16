// Opt-in headless SERP fallback — Design §9.5f.1 / V-OUT-7.
// Playwright is optional; probe + dynamic import so the daemon runs without it.

import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertPublicHttpsUrl } from "./skill-remote.js";
import type { WebSearchHit } from "./web-search.js";

/** Fixed-template SERP hosts only (Design §9.5f.1) — including redirect hops. */
const SERP_PLAIN_HOST_SUFFIXES = ["bing.com", "google.com", "baidu.com"] as const;
const SERP_PLAIN_MAX_REDIRECTS = 8;

function assertSerpPlainFetchUrl(raw: string): string {
  const url = assertPublicHttpsUrl(raw);
  const host = url.hostname.toLowerCase();
  const onAllowlist = SERP_PLAIN_HOST_SUFFIXES.some(
    (s) => host === s || host.endsWith(`.${s}`),
  );
  if (!onAllowlist) {
    throw new Error(`envoyhome.ssrf_refused: SERP host refused: ${host}`);
  }
  return url.href;
}

export type BrowserSerpEngine = "bing" | "google" | "baidu";
/** Stage B — which headless engine fetches fixed SERP HTML. */
export type SerpBrowserEngine = "chromium" | "obscura";

/** Chromium / plain-HTTP SERP leg wall clock (Design §9.5f.1). */
export const BROWSER_SERP_TIMEOUT_MS = 90_000;
/** Obscura cold start + Baidu render — budget generously (especially Windows). */
export const OBSCURA_SERP_TIMEOUT_MS = 120_000;
export const OBSCURA_SERP_TIMEOUT_WINDOWS_MS = 180_000;

/** Whole browser-leg budget for the resolved headless engine. */
export function browserSerpLegBudgetMs(serpEngine: SerpBrowserEngine): number {
  if (serpEngine === "obscura") {
    return process.platform === "win32"
      ? OBSCURA_SERP_TIMEOUT_WINDOWS_MS
      : OBSCURA_SERP_TIMEOUT_MS;
  }
  return BROWSER_SERP_TIMEOUT_MS;
}

export const BROWSER_SERP_MAX_HITS = 8;
export const BROWSER_SERP_RATE_MS = 10_000;

export type BrowserRuntimeStatus = "ready" | "missing";

const FALLBACK_BROWSER_INSTALL_HINT = "npx playwright install chromium";

function shellQuote(path: string): string {
  if (!/[ \t"$`\\]/.test(path)) return path;
  return `"${path.replace(/(["\\$`])/g, "\\$1")}"`;
}

/**
 * Resolve the Playwright CLI that matches the daemon's driver.
 * Packaged desktop ships `resources/daemon/node_modules/playwright` but often
 * has no `npx` on PATH — prefer the local CLI so the Chromium version matches.
 */
export function resolveLocalPlaywrightCli(
  fromUrl: string = import.meta.url,
): string | null {
  const here = dirname(fileURLToPath(fromUrl));
  const candidates = [
    join(here, "node_modules", "playwright", "cli.js"),
    join(here, "..", "node_modules", "playwright", "cli.js"),
    join(here, "..", "..", "node_modules", "playwright", "cli.js"),
    // Packaged: dist-daemon/main.mjs → node_modules beside the bundle.
    join(here, "..", "..", "..", "node_modules", "playwright", "cli.js"),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  try {
    const req = createRequire(fromUrl);
    const pkgJson = req.resolve("playwright/package.json");
    const cli = join(dirname(pkgJson), "cli.js");
    if (existsSync(cli)) return cli;
  } catch {
    /* driver not resolvable */
  }
  return null;
}

/**
 * Owner-facing one-liner (copyable). The npm `playwright` driver is a daemon
 * dependency; Chromium binaries remain Owner opt-in — Design §9.5f.1 / Stage E.
 * Prefer Obscura (bundled / auto-install) when using `auto`; Chromium is the
 * optional SERP/managed fallback. Run on the **daemon host** (not a phone UI).
 * Never silent-download Chromium.
 */
export function browserInstallHint(): string {
  const cli = resolveLocalPlaywrightCli();
  if (cli) {
    return `node ${shellQuote(cli)} install chromium`;
  }
  return FALLBACK_BROWSER_INSTALL_HINT;
}

/** Probe optional Playwright + Chromium (no launch). */
export async function probeBrowserRuntime(): Promise<{
  status: BrowserRuntimeStatus;
  installHint: string;
}> {
  const hint = browserInstallHint();
  try {
    const pw = await import("playwright").catch(() => null);
    if (!pw?.chromium) {
      return { status: "missing", installHint: hint };
    }
    // executablePath throws if browsers not installed.
    const path = pw.chromium.executablePath();
    if (!path || typeof path !== "string" || !existsSync(path)) {
      return { status: "missing", installHint: hint };
    }
    return { status: "ready", installHint: hint };
  } catch {
    return { status: "missing", installHint: hint };
  }
}

export function serpUrl(engine: BrowserSerpEngine, query: string): string {
  const q = encodeURIComponent(query);
  if (engine === "google") {
    return `https://www.google.com/search?q=${q}&hl=en`;
  }
  if (engine === "baidu") {
    // Fixed SERP template only (Design §9.5f.1) — no free navigation.
    return `https://www.baidu.com/s?wd=${q}`;
  }
  return `https://www.bing.com/search?q=${q}`;
}

/** Exported for fixture tests. */
export function parseBingSerpHtml(html: string, count: number): WebSearchHit[] {
  const results: WebSearchHit[] = [];
  // Bing organic: <li class="b_algo"> … <h2><a href>
  const blocks = html.matchAll(
    /<li[^>]*class="[^"]*b_algo[^"]*"[^>]*>([\s\S]*?)<\/li>/gi,
  );
  for (const block of blocks) {
    if (results.length >= count) break;
    const chunk = block[1] ?? "";
    const am = chunk.match(/<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!am) continue;
    const url = cleanHref(am[1] ?? "");
    const title = stripTags(decodeHtml(am[2] ?? "")).trim();
    if (!url || !/^https?:\/\//i.test(url)) continue;
    if (results.some((r) => r.url === url)) continue;
    const sm = chunk.match(/class="[^"]*b_caption[^"]*"[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i);
    const description = sm ? stripTags(decodeHtml(sm[1] ?? "")).trim().slice(0, 500) : "";
    results.push({ title: title || url, url, description });
  }
  return results;
}

/** Exported for fixture tests. */
export function parseGoogleSerpHtml(html: string, count: number): WebSearchHit[] {
  const results: WebSearchHit[] = [];
  // Classic organic: <a href="/url?q=…"> or direct https in result blocks.
  // Prefer <div class="g"> … <a href="https://…">
  const blocks = html.matchAll(/<div[^>]*class="[^"]*\bg\b[^"]*"[^>]*>([\s\S]*?)<\/div>\s*(?=<div[^>]*class="[^"]*\bg\b|<\/div>|<footer|$)/gi);
  for (const block of blocks) {
    if (results.length >= count) break;
    const chunk = block[1] ?? "";
    const am =
      chunk.match(/<a[^>]+href="(https?:\/\/(?!www\.google\.)[^"]+)"[^>]*>\s*<h3[^>]*>([\s\S]*?)<\/h3>/i) ??
      chunk.match(/<a[^>]+href="\/url\?q=([^&"]+)[^"]*"[^>]*>\s*<h3[^>]*>([\s\S]*?)<\/h3>/i);
    if (!am) continue;
    let url = cleanHref(decodeURIComponent(am[1] ?? ""));
    if (url.startsWith("http") === false && am[1]) {
      try {
        url = decodeURIComponent(am[1]);
      } catch {
        continue;
      }
    }
    if (!url || !/^https?:\/\//i.test(url)) continue;
    if (/google\.(com|[a-z.]+)\//i.test(url)) continue;
    if (results.some((r) => r.url === url)) continue;
    const title = stripTags(decodeHtml(am[2] ?? "")).trim();
    const sm = chunk.match(/<div[^>]*data-sncf="1"[^>]*>([\s\S]*?)<\/div>/i) ??
      chunk.match(/<span[^>]*class="[^"]*aCOpRe[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    const description = sm ? stripTags(decodeHtml(sm[1] ?? "")).trim().slice(0, 500) : "";
    results.push({ title: title || url, url, description });
  }
  // Fallback: loose https links with h3
  if (results.length === 0) {
    const loose = html.matchAll(
      /<a[^>]+href="(https?:\/\/(?!accounts\.google|www\.google)[^"]+)"[^>]*>[\s\S]*?<h3[^>]*>([\s\S]*?)<\/h3>/gi,
    );
    for (const m of loose) {
      if (results.length >= count) break;
      const url = cleanHref(m[1] ?? "");
      if (!url || results.some((r) => r.url === url)) continue;
      results.push({
        title: stripTags(decodeHtml(m[2] ?? "")).trim() || url,
        url,
        description: "",
      });
    }
  }
  return results;
}

/** Exported for fixture tests — Baidu organic results (prefer `mu=` real URL). */
export function parseBaiduSerpHtml(html: string, count: number): WebSearchHit[] {
  const results: WebSearchHit[] = [];
  // Common organic containers: result / c-container with optional mu= real target.
  const blocks = html.matchAll(
    /<div[^>]*(?:class="[^"]*(?:result|c-container)[^"]*"|tpl="[^"]+")[^>]*>([\s\S]*?)(?=<div[^>]*(?:class="[^"]*(?:result|c-container)|id="\d+")|<\/div>\s*<div id="page"|$)/gi,
  );
  for (const block of blocks) {
    if (results.length >= count) break;
    const full = block[0] ?? "";
    const chunk = block[1] ?? "";
    const mu =
      full.match(/\smu="(https?:\/\/[^"]+)"/i)?.[1] ??
      chunk.match(/\smu="(https?:\/\/[^"]+)"/i)?.[1];
    const am =
      chunk.match(/<h3[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i) ??
      chunk.match(/<a[^>]+href="([^"]+)"[^>]*>\s*<h3[^>]*>([\s\S]*?)<\/h3>/i);
    if (!am && !mu) continue;
    let url = cleanHref(mu ?? am?.[1] ?? "");
    if (!url || !/^https?:\/\//i.test(url)) continue;
    // Skip Baidu chrome / redirect-only when we have no real target.
    if (/baidu\.com\/(s\?|link\?|baidu\.php)/i.test(url) && !mu) continue;
    if (/baidu\.com\/(s\?|baidu\.php)/i.test(url)) continue;
    if (results.some((r) => r.url === url)) continue;
    const title = stripTags(decodeHtml(am?.[2] ?? "")).trim();
    const sm =
      chunk.match(/class="[^"]*c-abstract[^"]*"[^>]*>([\s\S]*?)<\//i) ??
      chunk.match(/class="[^"]*content-right_8Zs40[^"]*"[^>]*>([\s\S]*?)<\//i);
    const description = sm ? stripTags(decodeHtml(sm[1] ?? "")).trim().slice(0, 500) : "";
    results.push({ title: title || url, url, description });
  }
  // Fallback: h3>a with http(s) when block regex misses modern markup.
  if (results.length === 0) {
    const loose = html.matchAll(/<h3[^>]*>\s*<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi);
    for (const m of loose) {
      if (results.length >= count) break;
      const url = cleanHref(m[1] ?? "");
      if (!url || /baidu\.com\//i.test(url)) continue;
      if (results.some((r) => r.url === url)) continue;
      results.push({
        title: stripTags(decodeHtml(m[2] ?? "")).trim() || url,
        url,
        description: "",
      });
    }
  }
  return results;
}

export function looksLikeCaptchaOrBlock(html: string): boolean {
  const h = html.toLowerCase();
  return (
    h.includes("captcha") ||
    h.includes("unusual traffic") ||
    h.includes("enable javascript") ||
    h.includes("detected unusual traffic") ||
    h.includes("our systems have detected") ||
    h.includes("网络不给力") ||
    h.includes("安全验证") ||
    h.includes("百度安全验证") ||
    (h.includes("challenge") && h.includes("cloudflare"))
  );
}

export type BrowserSerpResult = {
  engine?: BrowserSerpEngine;
  results: WebSearchHit[];
  error?: string;
  code?:
    | "captcha_or_block"
    | "timeout"
    | "runtime_missing"
    | "browser_busy"
    | "browser_rate_limited"
    | "parse_empty";
  /** Wall ms for the SERP leg (diagnostics / webGrounding). */
  elapsedMs?: number;
  budgetMs?: number;
  serpEngine?: SerpBrowserEngine;
};

function withSerpTiming(
  serpEngine: SerpBrowserEngine,
  started: number,
  clock: () => number,
  r: BrowserSerpResult,
): BrowserSerpResult {
  return {
    ...r,
    elapsedMs: Math.max(0, clock() - started),
    budgetMs: browserSerpLegBudgetMs(serpEngine),
    serpEngine,
  };
}

/** Wait for an in-flight SERP leg (same household lock); not for rate spacing. */
export const BROWSER_GATE_WAIT_MS = 60_000;

/** Injectable for tests — returns HTML for a SERP URL. */
export type BrowserFetchHtml = (url: string, timeoutMs: number) => Promise<string>;

const SERP_PLAIN_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/**
 * Lightweight SERP fetch (no Playwright/Obscura). Works for many fixed-template URLs
 * (e.g. Baidu/Bing) when headless runtime is missing or blocked.
 */
export async function fetchSerpHtmlPlain(
  url: string,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), Math.max(1000, timeoutMs));
  try {
    let current = assertSerpPlainFetchUrl(url);
    const headers = {
      Accept: "text/html,application/xhtml+xml",
      "Accept-Language": "zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7",
      "User-Agent": SERP_PLAIN_UA,
    };
    for (let hop = 0; hop <= SERP_PLAIN_MAX_REDIRECTS; hop++) {
      const res = await fetchImpl(current, {
        method: "GET",
        redirect: "manual",
        signal: ac.signal,
        headers,
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) {
          throw new Error("envoyhome.ssrf_refused: SERP redirect without Location");
        }
        current = assertSerpPlainFetchUrl(new URL(loc, current).href);
        continue;
      }
      if (!res.ok) {
        throw new Error(`SERP HTTP ${res.status}`);
      }
      return await res.text();
    }
    throw new Error("envoyhome.ssrf_refused: too many SERP redirects");
  } finally {
    clearTimeout(timer);
  }
}

let browserBusy = false;
let lastBrowserAt = 0;

/** Test hook. */
export function __resetBrowserSerpGatesForTests(): void {
  browserBusy = false;
  lastBrowserAt = 0;
}

/**
 * Shared household browser lock (SERP fallback + §9.5g browser tool).
 * `rateLimit` (default true) applies the §9.5f.1 SERP 10s spacing — use
 * `rateLimit: false` for the interactive `browser` tool (concurrency only).
 */
export function tryAcquireBrowserGate(
  now: (() => number) | { now?: () => number; rateLimit?: boolean } = Date.now,
): {
  ok: boolean;
  error?: string;
  code?: "browser_busy" | "browser_rate_limited";
} {
  const opts =
    typeof now === "function" ? { now, rateLimit: true as boolean } : { now: Date.now, rateLimit: true, ...now };
  const clock = opts.now ?? Date.now;
  const rateLimit = opts.rateLimit !== false;
  if (browserBusy) {
    return {
      ok: false,
      error: "another household SERP/browser search is in progress",
      code: "browser_busy",
    };
  }
  if (rateLimit && clock() - lastBrowserAt < BROWSER_SERP_RATE_MS) {
    const waitSec = Math.ceil((BROWSER_SERP_RATE_MS - (clock() - lastBrowserAt)) / 1000);
    return {
      ok: false,
      error: `browser search spacing (retry in ~${waitSec}s)`,
      code: "browser_rate_limited",
    };
  }
  browserBusy = true;
  return { ok: true };
}

export function releaseBrowserGate(input?: {
  rateLimit?: boolean;
  /** Arm the 10s SERP spacing only after a successful SERP (≥1 hit). */
  armRateAfterSuccess?: boolean;
  now?: () => number;
}): void {
  browserBusy = false;
  if (input?.rateLimit !== false && input?.armRateAfterSuccess) {
    lastBrowserAt = (input.now ?? Date.now)();
  }
}

/**
 * Attended UX: block on concurrency and (optionally) the post-hit 10s SERP spacing.
 * Unattended / probe keeps `waitRateLimit: false` for instant fail.
 */
export async function acquireBrowserGateForSerp(
  now: () => number = Date.now,
  opts?: { waitRateLimit?: boolean },
): Promise<ReturnType<typeof tryAcquireBrowserGate>> {
  const deadline = now() + BROWSER_GATE_WAIT_MS;
  const waitRateLimit = opts?.waitRateLimit === true;
  while (true) {
    const gate = tryAcquireBrowserGate({ now, rateLimit: true });
    if (gate.ok) return gate;
    if (gate.code === "browser_rate_limited" && !waitRateLimit) return gate;
    if (now() >= deadline) return gate;
    await new Promise((r) => setTimeout(r, 200));
  }
}

async function resolveHeadlessSerpFetch(
  serpEngine: SerpBrowserEngine,
): Promise<BrowserFetchHtml | undefined> {
  if (serpEngine === "obscura") {
    const { probeObscuraRuntime, runObscuraFetchHtml } = await import(
      "./web-extract-obscura.js"
    );
    const probe = await probeObscuraRuntime();
    if (probe.status !== "ready" || !probe.binary) return undefined;
    const binary = probe.binary;
    return (url, timeoutMs) => runObscuraFetchHtml(url, timeoutMs, { binary });
  }
  const probe = await probeBrowserRuntime();
  if (probe.status !== "ready") return undefined;
  return defaultPlaywrightFetchHtml;
}

export async function runBrowserSerpFallback(input: {
  query: string;
  count: number;
  engines: BrowserSerpEngine[];
  /** Stage B — default chromium. */
  serpBrowserEngine?: SerpBrowserEngine;
  /** Override launch (tests). */
  fetchHtml?: BrowserFetchHtml;
  /** Plain HTTP SERP when headless missing (defaults to global fetch). */
  plainFetch?: typeof fetch;
  now?: () => number;
  /** Attended chat — wait out §9.5f.1 SERP spacing instead of instant `browser_rate_limited`. */
  waitSerpRateLimit?: boolean;
}): Promise<BrowserSerpResult> {
  const clock = input.now ?? Date.now;
  const outerStarted = clock();
  const serpEngine: SerpBrowserEngine =
    input.serpBrowserEngine === "obscura" ? "obscura" : "chromium";
  const gate = await acquireBrowserGateForSerp(clock, {
    waitRateLimit: input.waitSerpRateLimit === true,
  });
  if (!gate.ok) {
    return withSerpTiming(serpEngine, outerStarted, clock, {
      results: [],
      error: gate.error ?? "browser_busy",
      code: gate.code ?? "browser_busy",
    });
  }

  const count = Math.min(BROWSER_SERP_MAX_HITS, Math.max(1, input.count));
  let armRateAfterSuccess = false;
  const engines =
    input.engines.length > 0
      ? input.engines
      : (["bing", "google"] as BrowserSerpEngine[]);
  const plainImpl = input.plainFetch ?? fetch;
  const plainFetch: BrowserFetchHtml = (url, timeoutMs) =>
    fetchSerpHtmlPlain(url, timeoutMs, plainImpl);

  const strategies: BrowserFetchHtml[] = [];
  if (input.fetchHtml) {
    strategies.push(input.fetchHtml);
  } else {
    const headless = await resolveHeadlessSerpFetch(serpEngine);
    if (headless) {
      // Headless first for Baidu/CAPTCHA-heavy SERPs (`2026-12-15z`).
      strategies.push(headless);
      strategies.push(plainFetch);
    } else {
      strategies.push(plainFetch);
    }
  }

  const legBudgetMs = browserSerpLegBudgetMs(serpEngine);
  const started = clock();
  try {
    let lastError = "parse_empty";
    let lastCode: BrowserSerpResult["code"] = "parse_empty";
    for (const engine of engines) {
      const remaining = legBudgetMs - (clock() - started);
      if (remaining < 2000) {
        return withSerpTiming(serpEngine, started, clock, {
          results: [],
          error: "timeout",
          code: "timeout",
          engine,
        });
      }
      const url = serpUrl(engine, input.query);
      let engineHit = false;
      const plainReserveMs =
        strategies.length > 1
          ? Math.min(8_000, Math.floor(remaining * 0.3))
          : 0;
      for (let si = 0; si < strategies.length; si++) {
        const doFetch = strategies[si]!;
        const slice =
          strategies.length > 1 && si === 0
            ? Math.max(2000, remaining - plainReserveMs)
            : Math.max(2000, remaining);
        let html: string;
        try {
          html = await doFetch(url, slice);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/timeout|aborted/i.test(msg)) {
            lastError = "timeout";
            lastCode = "timeout";
            continue;
          }
          lastError = msg;
          lastCode = "parse_empty";
          continue;
        }
        if (looksLikeCaptchaOrBlock(html)) {
          lastError = "captcha_or_block";
          lastCode = "captcha_or_block";
          continue;
        }
        const results =
          engine === "bing"
            ? parseBingSerpHtml(html, count)
            : engine === "baidu"
              ? parseBaiduSerpHtml(html, count)
              : parseGoogleSerpHtml(html, count);
        if (results.length > 0) {
          armRateAfterSuccess = true;
          return withSerpTiming(serpEngine, started, clock, { engine, results });
        }
        lastError = "parse_empty";
        lastCode = "parse_empty";
        engineHit = true;
      }
      if (!engineHit && strategies.length === 0) {
        lastError = "runtime_missing";
        lastCode = "runtime_missing";
      }
    }
    return withSerpTiming(serpEngine, started, clock, {
      results: [],
      error: lastError,
      code: lastCode,
    });
  } finally {
    releaseBrowserGate({
      rateLimit: true,
      armRateAfterSuccess,
      now: clock,
    });
  }
}

async function defaultPlaywrightFetchHtml(url: string, timeoutMs: number): Promise<string> {
  const pw = await import("playwright");
  const browser = await pw.chromium.launch({
    headless: true,
    args: ["--disable-dev-shm-usage"],
  });
  try {
    const context = await browser.newContext({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      locale: "en-US",
    });
    await context.route("**/*", (route) => {
      const t = route.request().resourceType();
      if (t === "image" || t === "media" || t === "font") {
        return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    // Brief settle for late organic nodes.
    await new Promise((r) => setTimeout(r, Math.min(1500, Math.max(200, timeoutMs / 10))));
    return await page.content();
  } finally {
    await browser.close().catch(() => undefined);
  }
}

function cleanHref(href: string): string {
  const t = href.trim();
  if (t.startsWith("//")) return `https:${t}`;
  return t;
}

function stripTags(s: string): string {
  return s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

function decodeHtml(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}
