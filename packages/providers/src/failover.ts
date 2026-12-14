/**
 * Whether a model `complete()` failure may soft-fallback to another provider
 * (Design §8.2 Local-only cloud fallback / V-LLM-12).
 * Fail closed on auth, client 4xx (incl. 429 rate limit), and policy errors —
 * rate limits are not treated as "local down" (stay-local-or-fail).
 */
export function isFailoverableProviderError(err: unknown): boolean {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : String(err ?? "");
  const m = message.toLowerCase();
  if (
    /cancelled|aborterror|privacy_local_unavailable|bad_params|unauthorized|401|403|429|rate.?limit|invalid.?api.?key|invalid_request|400\b|404\b|policy/.test(
      m,
    )
  ) {
    return false;
  }
  if (
    /timeout|timed out|econn|enotfound|eai_again|network|unreachable|connection|refused|reset|fetch failed|socket|502|503|504|ssl|tls|dns|broken pipe|ehostunreach|etimedout/.test(
      m,
    )
  ) {
    return true;
  }
  const status =
    err && typeof err === "object" && "status" in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  if (Number.isFinite(status) && status >= 500) return true;
  return false;
}

/**
 * Local chat returned HTTP 404 because the wired model id is missing on the sidecar.
 * Eligible for one cloud soft-fallback when Local-only cloud fallback is on (V-LLM-12).
 */
export function isLocalChatModelNotFoundError(err: unknown): boolean {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : String(err ?? "");
  const m = message.toLowerCase();
  if (!/\b404\b/.test(m)) return false;
  if (/unauthorized|invalid.?api.?key|401|403/.test(m)) return false;
  return /model_not_found|model not found|model error|does not exist|unknown model/.test(
    m,
  );
}
