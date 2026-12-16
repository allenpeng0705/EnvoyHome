// Classify web_search tool outcomes — separates harness timeout vs SERP wall clock vs fast failures.

export type WebGroundingFailureKind =
  | "harness_tool_timeout"
  | "serp_wall_timeout"
  | "serp_inner_timeout"
  | "primary_timeout"
  | "serp_captcha_or_block"
  | "serp_browser_busy"
  | "serp_browser_rate_limited"
  | "serp_runtime_missing"
  | "serp_parse_empty"
  | "serp_other"
  | "tool_error_text";

const HARNESS_TIMEOUT_RE = /^tool timed out after (\d+)ms/i;

/** Harness error text embeds the configured executor budget, not wall time. */
export function parseHarnessToolTimeoutBudgetMs(
  resultText: string | undefined,
): number | undefined {
  const m = HARNESS_TIMEOUT_RE.exec((resultText ?? "").trim());
  if (!m) return undefined;
  const ms = Number(m[1]);
  return Number.isFinite(ms) ? ms : undefined;
}

export function parseWebSearchResultText(
  resultText: string | undefined,
): Record<string, unknown> | undefined {
  if (!resultText?.trim()) return undefined;
  try {
    const v = JSON.parse(resultText) as unknown;
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* plain text — harness or exec error */
  }
  return undefined;
}

export function classifyWebSearchFailure(input: {
  resultText?: string;
  payload?: Record<string, unknown>;
  /** Harness-measured tool execute duration (truthful wall clock). */
  toolDurationMs?: number;
}): {
  failureKind?: WebGroundingFailureKind;
  elapsedMs?: number;
  budgetMs?: number;
  /** Executor budget from harness error text (not wall time). */
  harnessExecutorBudgetMs?: number;
  errorSnippet?: string;
} {
  const raw = (input.resultText ?? "").trim();
  const harness = HARNESS_TIMEOUT_RE.exec(raw);
  if (harness) {
    const budgetMs = Number(harness[1]);
    const wall =
      typeof input.toolDurationMs === "number" && Number.isFinite(input.toolDurationMs)
        ? input.toolDurationMs
        : undefined;
    // Stale harness: grace timer raced from t=0 — false "timeout" ~2s with full cap in text.
    if (
      wall !== undefined &&
      Number.isFinite(budgetMs) &&
      budgetMs >= 60_000 &&
      wall <= 3_500
    ) {
      return {
        failureKind: "tool_error_text",
        elapsedMs: wall,
        harnessExecutorBudgetMs: budgetMs,
        budgetMs,
        errorSnippet: `false harness timeout at ${wall}ms (executor cap ${budgetMs}ms) — update envoy-harness`,
      };
    }
    return {
      failureKind: "harness_tool_timeout",
      ...(wall !== undefined ? { elapsedMs: wall } : {}),
      ...(Number.isFinite(budgetMs) ? { harnessExecutorBudgetMs: budgetMs, budgetMs } : {}),
      errorSnippet: raw.slice(0, 160),
    };
  }

  const p = input.payload ?? parseWebSearchResultText(raw);
  if (!p) {
    if (raw && !raw.startsWith("{")) {
      return { failureKind: "tool_error_text", errorSnippet: raw.slice(0, 160) };
    }
    return {};
  }

  const elapsedMs = typeof p.elapsedMs === "number" ? p.elapsedMs : undefined;
  const budgetMs = typeof p.budgetMs === "number" ? p.budgetMs : undefined;
  const code = typeof p.code === "string" ? p.code.trim() : "";
  const err = typeof p.error === "string" ? p.error.trim() : "";

  if (/primary_timeout/i.test(err)) {
    return {
      failureKind: "primary_timeout",
      ...(elapsedMs !== undefined ? { elapsedMs } : {}),
      ...(budgetMs !== undefined ? { budgetMs } : {}),
      errorSnippet: err.slice(0, 160),
    };
  }

  if (code === "timeout") {
    const wall =
      budgetMs !== undefined &&
      elapsedMs !== undefined &&
      elapsedMs >= Math.floor(budgetMs * 0.8);
    return {
      failureKind: wall ? "serp_wall_timeout" : "serp_inner_timeout",
      ...(elapsedMs !== undefined ? { elapsedMs } : {}),
      ...(budgetMs !== undefined ? { budgetMs } : {}),
      errorSnippet: (err || code).slice(0, 160),
    };
  }

  const codeMap: Record<string, WebGroundingFailureKind> = {
    captcha_or_block: "serp_captcha_or_block",
    browser_busy: "serp_browser_busy",
    browser_rate_limited: "serp_browser_rate_limited",
    runtime_missing: "serp_runtime_missing",
    parse_empty: "serp_parse_empty",
  };
  if (code && codeMap[code]) {
    return {
      failureKind: codeMap[code],
      ...(elapsedMs !== undefined ? { elapsedMs } : {}),
      ...(budgetMs !== undefined ? { budgetMs } : {}),
      errorSnippet: (err || code).slice(0, 160),
    };
  }
  if (code || err) {
    return {
      failureKind: "serp_other",
      ...(elapsedMs !== undefined ? { elapsedMs } : {}),
      ...(budgetMs !== undefined ? { budgetMs } : {}),
      errorSnippet: (err || code).slice(0, 160),
    };
  }
  return {};
}

/** Model-facing JSON — drops internal caps local models confuse with wait time. */
export function webSearchPayloadForModel(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...payload };
  delete out.budgetMs;
  delete out.serpEngine;
  delete out.leg;
  return out;
}

/**
 * Adds `timingSummary` so locals do not narrate `budgetMs` as seconds waited.
 * Keeps `budgetMs` on the full payload for webGrounding (strip at stringify for model).
 */
export function enrichWebSearchTimingFields(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const waited = typeof payload.elapsedMs === "number" ? payload.elapsedMs : undefined;
  const cap = typeof payload.budgetMs === "number" ? payload.budgetMs : undefined;
  const code = typeof payload.code === "string" ? payload.code.trim() : "";
  const errStr = typeof payload.error === "string" ? payload.error.trim() : "";
  const hits = Array.isArray(payload.results) ? payload.results.length : 0;
  if (waited === undefined) return payload;

  if (hits > 0 && !code && !errStr) {
    return { ...payload, timingSummary: `tool ran ${waited}ms` };
  }

  let timingSummary: string;
  if (cap !== undefined && code === "timeout" && waited < cap * 0.8) {
    timingSummary =
      `failed after ${waited}ms (not ${Math.round(cap / 1000)}s) — SERP subprocess aborted early; ` +
      `tell the user ~${(waited / 1000).toFixed(1)}s, never ${Math.round(cap / 1000)}s`;
  } else if (cap !== undefined) {
    timingSummary = `tool ran ${waited}ms (SERP wall limit ${cap}ms)`;
  } else {
    timingSummary = `tool ran ${waited}ms`;
  }

  const hint =
    typeof payload.hint === "string" && payload.hint.trim() ? payload.hint.trim() : "";
  const modelHint =
    "Use timingSummary for how long web_search ran; do not claim budget/limit ms as seconds waited.";

  const classified = classifyWebSearchFailure({ payload: { ...payload, timingSummary } });
  return {
    ...payload,
    timingSummary,
    ...(classified.failureKind ? { failureKind: classified.failureKind } : {}),
    hint: hint ? `${hint} ${modelHint}` : modelHint,
  };
}

/** Human-readable verdict for probe UI / doctor. */
export function describeWebSearchFailure(kind: WebGroundingFailureKind | undefined): string {
  switch (kind) {
    case "harness_tool_timeout":
      return "Harness killed the tool (executor budget) — not the SERP wall clock inside web_search.";
    case "serp_wall_timeout":
      return "SERP leg used most of its wall-clock budget (likely slow Obscura/network).";
    case "serp_inner_timeout":
      return "Reported timeout but finished quickly — often Obscura CLI --timeout or spawn error, not the 90–180s SERP budget.";
    case "primary_timeout":
      return "DuckDuckGo/API primary timed out before browser fallback.";
    case "serp_captcha_or_block":
      return "SERP HTML looked blocked (CAPTCHA / 安全验证) — not a clock timeout.";
    case "serp_browser_busy":
      return "Another household SERP was in progress (browser_busy).";
    case "serp_browser_rate_limited":
      return "SERP rate spacing — wait ~10s after a successful search.";
    case "serp_runtime_missing":
      return "Obscura/Chromium not runnable at search time (runtime_missing).";
    case "serp_parse_empty":
      return "SERP returned HTML but no organic hits (parse_empty).";
    case "tool_error_text":
      return "Tool returned non-JSON text (crash, harness, or dispatch error).";
    case "serp_other":
      return "SERP failed with another error code — see errorSnippet.";
    default:
      return "No classified failure.";
  }
}