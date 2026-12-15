// llama.cpp OpenAI-compat shim (Design §8.1).
// Same complete() as openai-compat: native tools + tool_calls when the GGUF/server supports them,
// otherwise the adapter retries text-only and Home uses envoyhome-tools fence fallback.

import { createOpenAICompatProvider } from "./openai-compat.js";
import type { ModelProvider, ProviderSecretStore } from "./provider.js";

export function createLlamaCppProvider(input: {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  secrets: ProviderSecretStore;
  fetchImpl?: typeof fetch;
}): ModelProvider {
  return createOpenAICompatProvider({
    ...input,
    kind: "openai-compat",
  });
}
