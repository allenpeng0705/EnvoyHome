// Owner diagnostic — live SERP probe with timing (Design §9.5f hygiene; V-OUT-7).

import { registerResetHook } from "@envoyhome/test-utils";
import {
  browserSerpLegBudgetMs,
  runBrowserSerpFallback,
  type BrowserSerpEngine,
} from "./web-search-browser.js";
import { orderSerpEnginesForQuery } from "./web-search-serp-order.js";
import type { SerpBrowserEngineChoice } from "./engine-auto.js";
import {
  applyReadinessOverride,
  probeEngineReadiness,
  resolveSerpBrowserEngine,
} from "./engine-auto.js";
import {
  classifyWebSearchFailure,
  describeWebSearchFailure,
  type WebGroundingFailureKind,
} from "./web-search-failure.js";
import { probeObscuraRuntime, scheduleObscuraWarmup } from "./web-extract-obscura.js";
import type { WebSearchService } from "./web-search.js";
import { webSearchHarnessTimeoutMs } from "./home-harness-bridge.js";

const PROBE_MIN_INTERVAL_MS = 30_000;
let lastProbeAt = 0;

export function __resetWebSearchProbeForTests(): void {
  lastProbeAt = 0;
}

registerResetHook(() => {
  __resetWebSearchProbeForTests();
});

export type WebSearchProbeResult = {
  at: string;
  platform: string;
  /** Parent Agent `web_search` harness cap (0 = off — SERP budgets only). */
  harnessWebSearchTimeoutMs: number;
  query: string;
  obscuraBinary: string | null;
  obscuraHelpMs: number | null;
  obscuraHelpError?: string;
  effectiveSerpBrowserEngine: "chromium" | "obscura" | null;
  serpEngines: BrowserSerpEngine[];
  budgetMs: number;
  elapsedMs: number;
  hitCount: number;
  engine?: string;
  code?: string;
  error?: string;
  failureKind?: WebGroundingFailureKind;
  verdict: string;
  /** True when code is timeout and elapsedMs >= 80% of budgetMs. */
  likelyWallClockTimeout: boolean;
  harnessNote?: string;
};

export async function runWebSearchProbe(
  webSearch: WebSearchService,
  input: {
    query?: string;
    locale?: string;
    /** Skip 30s rate limit (tests). */
    force?: boolean;
  } = {},
): Promise<WebSearchProbeResult> {
  const now = Date.now();
  if (!input.force && now - lastProbeAt < PROBE_MIN_INTERVAL_MS) {
    const waitSec = Math.ceil((PROBE_MIN_INTERVAL_MS - (now - lastProbeAt)) / 1000);
    throw Object.assign(
      new Error(`envoyhome.rate_limited: web search probe spacing (~${waitSec}s)`),
      { code: "rate_limited" },
    );
  }
  lastProbeAt = now;

  const query = (input.query ?? "EnvoyHome probe").trim().slice(0, 120) || "EnvoyHome probe";
  const cfg = await webSearch.getPublicConfig();
  const readiness = applyReadinessOverride(await probeEngineReadiness());
  const effectiveSerp = resolveSerpBrowserEngine(
    cfg.serpBrowserEngine as SerpBrowserEngineChoice,
    readiness,
  );
  const serpEngine = effectiveSerp ?? "chromium";
  const budgetMs = browserSerpLegBudgetMs(serpEngine);
  const serpEngines = orderSerpEnginesForQuery(query, cfg.browserEngines).slice(0, 2);

  const obscura = await probeObscuraRuntime();
  if (obscura.binary) scheduleObscuraWarmup(obscura.binary);

  let obscuraHelpMs: number | null = null;
  let obscuraHelpError: string | undefined;
  if (obscura.binary) {
    const helpStarted = Date.now();
    try {
      const { execFile } = await import("node:child_process");
      const { promisify } = await import("node:util");
      const { dirname } = await import("node:path");
      const exec = promisify(execFile);
      await exec(obscura.binary, ["--help"], {
        timeout: 15_000,
        maxBuffer: 64_000,
        encoding: "utf8",
        cwd: dirname(obscura.binary),
      });
      obscuraHelpMs = Date.now() - helpStarted;
    } catch (err) {
      obscuraHelpMs = Date.now() - helpStarted;
      obscuraHelpError = (err instanceof Error ? err.message : String(err)).slice(0, 200);
    }
  }

  const started = Date.now();
  const serp = await runBrowserSerpFallback({
    query,
    count: 3,
    engines: serpEngines.length ? serpEngines : (["bing"] as BrowserSerpEngine[]),
    serpBrowserEngine: serpEngine,
    plainFetch: webSearch.fetchImpl,
  });
  const elapsedMs = Date.now() - started;

  const payload = {
    provider: cfg.provider,
    results: serp.results,
    ...(serp.code ? { code: serp.code } : {}),
    ...(serp.error ? { error: serp.error } : {}),
    ...(serp.engine ? { engine: serp.engine } : {}),
    elapsedMs,
    budgetMs,
    serpEngine,
    leg: "probe_serp",
  };
  const classified = classifyWebSearchFailure({ payload });
  const failureKind = classified.failureKind;
  const likelyWallClockTimeout =
    serp.code === "timeout" &&
    elapsedMs >= Math.floor(budgetMs * 0.8);

  const harnessWebSearchTimeoutMs = webSearchHarnessTimeoutMs();
  return {
    at: new Date().toISOString(),
    platform: process.platform,
    harnessWebSearchTimeoutMs,
    query,
    obscuraBinary: obscura.binary ?? "",
    obscuraHelpMs,
    ...(obscuraHelpError ? { obscuraHelpError } : {}),
    effectiveSerpBrowserEngine: effectiveSerp,
    serpEngines,
    budgetMs,
    elapsedMs,
    hitCount: serp.results.length,
    ...(serp.engine ? { engine: serp.engine } : {}),
    ...(serp.code ? { code: serp.code } : {}),
    ...(serp.error ? { error: serp.error } : {}),
    ...(failureKind ? { failureKind } : {}),
    verdict: describeWebSearchFailure(failureKind),
    likelyWallClockTimeout,
    ...(harnessWebSearchTimeoutMs > 0
      ? {
          harnessNote:
            "Parent Agent web_search has a harness cap — if chat fails at ~2s with 'timed out after Nms' and N >> elapsed, set ENVOYHOME_WEB_SEARCH_TOOL_TIMEOUT_MS=0 and rebuild.",
        }
      : {}),
  };
}