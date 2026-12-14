/** Prefer order for Home chat locals (Strata → llama.cpp → Ollama). Design §8.5 / §8.5.2. */

import {
  HOME_LOCAL_PROVIDER_ID,
  HOME_STRATA_PROVIDER_ID,
  OLLAMA_PROVIDER_ID,
} from "./ports.js";

export const LOCAL_CHAT_PROVIDER_PRIORITY = [
  HOME_STRATA_PROVIDER_ID,
  HOME_LOCAL_PROVIDER_ID,
  OLLAMA_PROVIDER_ID,
] as const;

export function localProviderPriority(id: string): number {
  const i = LOCAL_CHAT_PROVIDER_PRIORITY.indexOf(
    id as (typeof LOCAL_CHAT_PROVIDER_PRIORITY)[number],
  );
  return i >= 0 ? i : LOCAL_CHAT_PROVIDER_PRIORITY.length;
}

export function compareLocalProvidersByPriority(
  a: { id: string },
  b: { id: string },
): number {
  return localProviderPriority(a.id) - localProviderPriority(b.id);
}

export function pickPreferredLocalProvider<T extends { id: string }>(
  locals: readonly T[],
): T | undefined {
  if (locals.length === 0) return undefined;
  return [...locals].sort(compareLocalProvidersByPriority)[0];
}