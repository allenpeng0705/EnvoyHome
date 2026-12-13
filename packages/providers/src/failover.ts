/**
 * Whether a model `complete()` failure may soft-fallback to another provider
 * (Design §8.2 Local-only cloud fallback / V-LLM-12).
 * Fail closed on auth, client 4xx, and policy errors.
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
    /cancelled|aborterror|privacy_local_unavailable|bad_params|unauthorized|401|403|invalid.?api.?key|invalid_request|400\b|404\b|policy/.test(
      m,
    )
  ) {
    return false;
  }
  if (
    /timeout|timed out|econn|enotfound|eai_again|network|unreachable|connection|refused|reset|fetch failed|socket|502|503|504|429|ssl|tls|dns|broken pipe|ehostunreach|etimedout/.test(
      m,
    )
  ) {
    return true;
  }
  const status =
    err && typeof err === "object" && "status" in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  if (Number.isFinite(status) && (status === 429 || status >= 500)) return true;
  return false;
}
