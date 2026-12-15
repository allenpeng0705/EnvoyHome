// Per-turn web provenance from tool trace (Design §9.5f — `home:turn-finished.webGrounding`).

import type { TracedToolStep } from "./workflow-trace-materialize.js";
import {
  classifyWebSearchFailure,
  parseWebSearchResultText,
  type WebGroundingFailureKind,
} from "./web-search-failure.js";

export type WebGroundingSource = "none" | "web_search" | "web_research" | "web_extract";

export type { WebGroundingFailureKind };

export interface WebGrounding {
  source: WebGroundingSource;
  /** Organic / link hits (0 when search ran empty). */
  hitCount?: number;
  /** False when the tool ran but returned no usable hits / error payload. */
  ok?: boolean;
  provider?: string;
  engine?: string;
  urls?: string[];
  code?: string;
  /** Daemon-classified failure (timeout vs captcha vs harness). */
  failureKind?: WebGroundingFailureKind;
  /** ms — proves fast fail vs wall-clock timeout. */
  elapsedMs?: number;
  budgetMs?: number;
}

const WEB_GROUNDING_URL_CAP = 8;
const WEB_TOOLS = new Set(["web_search", "web_research", "web_extract"]);

function parseJsonObject(text: string | undefined): Record<string, unknown> | undefined {
  if (!text?.trim()) return undefined;
  try {
    const v = JSON.parse(text) as unknown;
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* ignore */
  }
  return undefined;
}

function pushUrl(out: string[], url: unknown): void {
  if (typeof url !== "string") return;
  const u = url.trim();
  if (!u || !/^https?:\/\//i.test(u)) return;
  if (out.includes(u)) return;
  if (out.length >= WEB_GROUNDING_URL_CAP) return;
  out.push(u);
}

function collectUrlsFromSearch(payload: Record<string, unknown>): string[] {
  const urls: string[] = [];
  const results = payload.results;
  if (Array.isArray(results)) {
    for (const row of results) {
      if (row && typeof row === "object") pushUrl(urls, (row as { url?: unknown }).url);
    }
  }
  return urls;
}

function collectUrlsFromResearch(payload: Record<string, unknown>): string[] {
  const urls: string[] = [];
  const links = payload.links;
  if (Array.isArray(links)) {
    for (const row of links) {
      if (row && typeof row === "object") pushUrl(urls, (row as { url?: unknown }).url);
      else if (typeof row === "string") pushUrl(urls, row);
    }
  }
  const extracts = payload.extracts;
  if (Array.isArray(extracts)) {
    for (const row of extracts) {
      if (row && typeof row === "object") pushUrl(urls, (row as { url?: unknown }).url);
    }
  }
  return urls;
}

function groundingFromSearchStep(step: TracedToolStep): WebGrounding {
  const payload =
    parseJsonObject(step.resultText) ?? parseWebSearchResultText(step.resultText);
  const urls = payload ? collectUrlsFromSearch(payload) : [];
  const hitCount = urls.length;
  const err = typeof payload?.error === "string" ? payload.error.trim() : "";
  const code = typeof payload?.code === "string" ? payload.code.trim() : undefined;
  const ok = hitCount > 0 && !err && !step.resultText?.match(/^tool timed out/i);
  const provider = typeof payload?.provider === "string" ? payload.provider : undefined;
  const engine = typeof payload?.engine === "string" ? payload.engine : undefined;
  const payloadFailure =
    typeof payload?.failureKind === "string" ? payload.failureKind.trim() : "";
  const diag = classifyWebSearchFailure({
    ...(step.resultText ? { resultText: step.resultText } : {}),
    ...(payload ? { payload } : {}),
    ...(typeof step.durationMs === "number" ? { toolDurationMs: step.durationMs } : {}),
  });
  const elapsedMs =
    typeof step.durationMs === "number"
      ? step.durationMs
      : typeof payload?.elapsedMs === "number"
        ? payload.elapsedMs
        : diag.elapsedMs;
  const budgetMs =
    typeof payload?.budgetMs === "number"
      ? payload.budgetMs
      : diag.harnessExecutorBudgetMs ?? diag.budgetMs;
  return {
    source: "web_search",
    hitCount,
    ok,
    ...(provider ? { provider } : {}),
    ...(engine ? { engine } : {}),
    ...(urls.length ? { urls } : {}),
    ...(code ? { code } : {}),
    ...(payloadFailure
      ? { failureKind: payloadFailure as WebGroundingFailureKind }
      : diag.failureKind
        ? { failureKind: diag.failureKind }
        : {}),
    ...(elapsedMs !== undefined ? { elapsedMs } : {}),
    ...(budgetMs !== undefined ? { budgetMs } : {}),
  };
}

function groundingFromResearchStep(step: TracedToolStep): WebGrounding {
  const payload = parseJsonObject(step.resultText);
  const urls = payload ? collectUrlsFromResearch(payload) : [];
  const hitCount = urls.length;
  const err = typeof payload?.error === "string" ? payload.error.trim() : "";
  const ok = hitCount > 0 && !err;
  const provider = typeof payload?.provider === "string" ? payload.provider : undefined;
  const engine = typeof payload?.engine === "string" ? payload.engine : undefined;
  return {
    source: "web_research",
    hitCount,
    ok,
    ...(provider ? { provider } : {}),
    ...(engine ? { engine } : {}),
    ...(urls.length ? { urls } : {}),
  };
}

function groundingFromExtractStep(step: TracedToolStep): WebGrounding {
  const payload = parseJsonObject(step.resultText);
  const url =
    typeof payload?.url === "string" && payload.url.trim() ? payload.url.trim() : undefined;
  const md = typeof payload?.markdown === "string" ? payload.markdown : "";
  const err = typeof payload?.error === "string" ? payload.error.trim() : "";
  const chars = typeof payload?.chars === "number" ? payload.chars : md.length;
  const hitCount = chars > 0 && !err ? 1 : 0;
  return {
    source: "web_extract",
    hitCount,
    ok: hitCount > 0,
    ...(url ? { urls: [url] } : {}),
  };
}

/** Authoritative web provenance for a finished turn (tool trace only). */
export function summarizeWebGrounding(steps: TracedToolStep[]): WebGrounding {
  let last: WebGrounding | undefined;
  for (const step of steps) {
    if (!WEB_TOOLS.has(step.name)) continue;
    if (step.name === "web_search") last = groundingFromSearchStep(step);
    else if (step.name === "web_research") last = groundingFromResearchStep(step);
    else if (step.name === "web_extract") last = groundingFromExtractStep(step);
  }
  return last ?? { source: "none" };
}