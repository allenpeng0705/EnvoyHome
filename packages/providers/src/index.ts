// @envoyhome/providers — model providers + mix router (B6).

export {
  type ChatMessage,
  type ChatContentPart,
  type CompletionRequest,
  type CompletionResult,
  type CompletionToolCall,
  type CompletionToolDef,
  type ModelProvider,
  type ProviderKind,
  type ProviderSecretStore,
  chatContentToText,
  MemorySecretStore,
} from "./provider.js";

export {
  chatMessagesToOpenAI,
  toolsToOpenAIWire,
  type OpenAIMessageWire,
} from "./openai-wire.js";

export {
  createOpenAICompatProvider,
  isOpenAIToolsWireRejection,
  type OpenAICompatOptions,
} from "./openai-compat.js";
export {
  generateOpenAIImage,
  peekProviderSecret,
  type OpenAIImageGenerateOpts,
  type OpenAIImageGenerateResult,
} from "./openai-images.js";
export {
  createAnthropicCompatProvider,
  type AnthropicCompatOptions,
  __anthropicBodyForTests,
} from "./anthropic-compat.js";
export {
  chatMessagesToAnthropic,
  toolsToAnthropicWire,
  isAnthropicToolsWireRejection,
} from "./anthropic-wire.js";
export { createLlamaCppProvider } from "./llama-cpp.js";
export { joinProviderUrl } from "./url.js";
export {
  MixRouter,
  type MixPolicy,
  type ModelMode,
  type PlacementFilter,
  type Placement,
  type RouteReason,
  type ProviderSlot,
  type PickDecision,
  type NeedClass,
  type NeedClassRule,
  type ModelProfile,
} from "./mix-router.js";
export {
  classifyNeedClass,
  DEFAULT_NEED_CLASS_RULES,
} from "./need-class.js";
export {
  rankByNeedClass,
  type LatencyClass,
  type ScoredCandidate,
} from "./model-score.js";
export { UsageTracker, type UsageCounters } from "./usage.js";
export {
  isFailoverableProviderError,
  isLocalChatModelNotFoundError,
} from "./failover.js";
