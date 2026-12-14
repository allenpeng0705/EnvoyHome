// Prefer /v1/models first id over a stale provider-row model (Strata pack switch, GGUF alias).

import type { CompletionRequest, ModelProvider } from "@envoyhome/providers";
import {
  HOME_LOCAL_PROVIDER_ID,
  HOME_STRATA_PROVIDER_ID,
} from "./ports.js";

export async function probeFirstServedModelId(
  baseUrl: string,
  apiKey?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | undefined> {
  const root = baseUrl.replace(/\/+$/, "");
  const url = root.endsWith("/v1") ? `${root}/models` : `${root}/v1/models`;
  try {
    const res = await fetchImpl(url, {
      ...(apiKey?.trim()
        ? { headers: { authorization: `Bearer ${apiKey.trim()}` } }
        : {}),
      signal: AbortSignal.timeout(2_500),
    });
    if (!res.ok) return undefined;
    const body = (await res.json()) as { data?: Array<{ id?: unknown }> };
    const data = Array.isArray(body.data) ? body.data : [];
    for (const row of data) {
      if (typeof row?.id === "string" && row.id.trim()) return row.id.trim();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** Belt-and-suspenders at complete() — registration should already match; probes fix races. */
export function wrapHomeLocalChatProvider(
  provider: ModelProvider,
  rec: { id: string; baseUrl?: string; model?: string },
  secretForProvider: () => string | undefined,
  opts?: { fetchImpl?: typeof fetch },
): ModelProvider {
  const fetchImpl = opts?.fetchImpl ?? fetch;
  if (
    rec.id !== HOME_STRATA_PROVIDER_ID &&
    rec.id !== HOME_LOCAL_PROVIDER_ID
  ) {
    return provider;
  }
  const base = rec.baseUrl?.trim();
  if (!base) return provider;
  return {
    ...provider,
    async complete(req: CompletionRequest) {
      const served = await probeFirstServedModelId(
        base,
        secretForProvider(),
        fetchImpl,
      );
      const configured =
        (typeof req.model === "string" && req.model.trim()) ||
        rec.model?.trim() ||
        "default";
      const model = served ?? configured;
      return provider.complete({ ...req, model });
    },
  };
}