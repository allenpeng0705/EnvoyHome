import type { BrowserSerpEngine } from "./web-search-browser.js";

/** True when the query likely needs China-accessible SERP (e.g. 电影). */
export function isCjkQuery(query: string): boolean {
  return /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/.test(query);
}

export function isZhLocale(locale: string | undefined): boolean {
  if (!locale?.trim()) return false;
  const l = locale.trim().toLowerCase().replace(/_/g, "-");
  return l.startsWith("zh") || l.endsWith("-cn") || l.includes("hans");
}

/**
 * For CJK queries, try Baidu before Bing/Google when reachable from the user's network.
 * Non-CJK: preserve Owner/config order (V-OUT-7: Bing before Google).
 */
export function orderSerpEnginesForQuery(
  query: string,
  engines: BrowserSerpEngine[],
): BrowserSerpEngine[] {
  const list = engines.length > 0 ? [...engines] : (["bing", "google", "baidu"] as BrowserSerpEngine[]);
  if (!isCjkQuery(query)) return list;
  const without = list.filter((e) => e !== "baidu");
  return ["baidu", ...without];
}

/**
 * DuckDuckGo HTML is often unreachable on CN networks (and slow elsewhere for CJK).
 * Skip the primary leg and go straight to Baidu-first browser SERP when fallback is on.
 */
export function shouldSkipDuckDuckGoPrimary(input: {
  provider: string;
  fallback: string;
  query: string;
  locale?: string;
  /** When false, still try DDG — plain HTTP Baidu/Bing SERP without Obscura/Chromium is unreliable (`2026-12-15z`). */
  headlessSerpReady?: boolean;
}): boolean {
  if (input.provider !== "duckduckgo" || input.fallback !== "browser") return false;
  if (input.headlessSerpReady !== true) return false;
  if (isCjkQuery(input.query)) return true;
  return isZhLocale(input.locale);
}