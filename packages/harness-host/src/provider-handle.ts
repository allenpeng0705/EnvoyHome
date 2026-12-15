// Daemon-mediated model calls (Design §6.1 provider_handle, §8.1).

import {
  MixRouter,
  chatContentToText,
  isFailoverableProviderError,
  isLocalChatModelNotFoundError,
  type MixPolicy,
  type ModelMode,
  type PlacementFilter,
  type PickDecision,
  type ChatMessage,
  type CompletionRequest,
  type CompletionToolCall,
  type ModelProvider,
} from "@envoyhome/providers";

export interface ProviderHandleOptions {
  router: MixRouter;
  mode: ModelMode;
  placementFilter?: PlacementFilter;
  defaultProviderId?: string;
  autoModelSwitch?: boolean;
  /** Privacy-tagged / sensitive tool output forces local (V-SEC-9). */
  forceLocal?: boolean;
  /**
   * Local only soft-fallback to cloud (Design §8.2 / V-LLM-12).
   * Mid-turn: one retry on cloud after a failoverable local complete() error.
   */
  localCloudFallback?: boolean;
  /** Turn text for needClass when auto-switch is on (optional pre-hint). */
  text?: string;
  /** Account needClass rules prepended to the bundled pack. */
  needClassRules?: MixPolicy["needClassRules"];
  requiresTools?: boolean;
  requiresVision?: boolean;
  minContextTokens?: number;
  /** Enabled local provider ids — used to allow cloud fallback after a local model 404 under Smart Routing. */
  localProviderIds?: string[];
  onPicked?: (decision: PickDecision) => void;
}

function lastUserText(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === "user") return chatContentToText(m.content);
  }
  return "";
}

export class ProviderHandle {
  private lastDecision: PickDecision | undefined;
  /**
   * After a mid-turn local→cloud soft-fallback, stick to that cloud pick for
   * the rest of the turn so later agent rounds do not re-hammer a dead local.
   */
  private stickyDecision: PickDecision | undefined;

  constructor(private readonly opts: ProviderHandleOptions) {}

  setMode(mode: ModelMode): void {
    this.opts.mode = mode;
  }

  setRouter(router: MixRouter): void {
    (this.opts as { router: MixRouter }).router = router;
  }

  lastPick(): PickDecision | undefined {
    return this.lastDecision;
  }

  /**
   * Whether the picked model profile allows OpenAI-style native tool calls.
   * Unset profile → try native (then fence). Explicit `supportsTools: false` → fence only.
   */
  pickedSupportsNativeTools(): boolean {
    const profile = this.lastDecision?.profile;
    if (!profile) return true;
    return profile.supportsTools !== false;
  }

  pickedToolWire(): "openai" | "anthropic" {
    const w = this.lastDecision?.profile?.toolWire;
    return w === "anthropic" ? "anthropic" : "openai";
  }

  /** Resolve (and emit onPicked) without calling the model — used when completionText short-circuits. */
  ensurePicked(text?: string): PickDecision {
    this.resolve(text);
    return this.lastDecision!;
  }

  private buildPolicy(text?: string): MixPolicy {
    return {
      mode: this.opts.mode,
      ...(this.opts.placementFilter !== undefined
        ? { placementFilter: this.opts.placementFilter }
        : {}),
      ...(this.opts.defaultProviderId !== undefined
        ? { defaultProviderId: this.opts.defaultProviderId }
        : {}),
      ...(this.opts.autoModelSwitch ? { autoModelSwitch: true } : {}),
      ...(this.opts.forceLocal ? { forceLocal: true } : {}),
      ...(this.opts.localCloudFallback ? { localCloudFallback: true } : {}),
      ...(this.opts.needClassRules !== undefined
        ? { needClassRules: this.opts.needClassRules }
        : {}),
      ...(this.opts.requiresTools !== undefined
        ? { requiresTools: this.opts.requiresTools }
        : {}),
      ...(this.opts.requiresVision !== undefined
        ? { requiresVision: this.opts.requiresVision }
        : {}),
      ...(this.opts.minContextTokens !== undefined
        ? { minContextTokens: this.opts.minContextTokens }
        : {}),
      ...(text !== undefined
        ? { text }
        : this.opts.text !== undefined
          ? { text: this.opts.text }
          : {}),
    };
  }

  private resolve(text?: string): ModelProvider {
    if (this.stickyDecision) {
      this.lastDecision = this.stickyDecision;
      return this.stickyDecision.provider;
    }
    const decision = this.opts.router.pickDetailed(this.buildPolicy(text));
    // Pick-time soft-fallback: stick for the turn (avoid re-probing a dead local).
    if (decision.reason === "local_fallback") {
      this.stickyDecision = decision;
    }
    this.lastDecision = decision;
    this.opts.onPicked?.(decision);
    return decision.provider;
  }

  async complete(req: Omit<CompletionRequest, "messages"> & { messages: ChatMessage[] }): Promise<{
    text: string;
    model: string;
    providerId: string;
    usage?: { promptTokens: number; completionTokens: number };
    toolCalls?: CompletionToolCall[];
  }> {
    const text =
      this.opts.autoModelSwitch === true
        ? this.opts.text ?? lastUserText(req.messages)
        : this.opts.text;
    const provider = this.resolve(text);
    try {
      const result = await provider.complete(req);
      return {
        text: result.text,
        model: result.model,
        providerId: provider.id,
        ...(result.usage !== undefined ? { usage: result.usage } : {}),
        ...(result.toolCalls !== undefined ? { toolCalls: result.toolCalls } : {}),
      };
    } catch (err) {
      // Mid-turn: one cloud soft-fallback after failoverable local failure (V-LLM-12).
      const first = this.lastDecision;
      const pickedLocal =
        first !== undefined &&
        (this.opts.localProviderIds?.includes(first.provider.id) === true ||
          this.opts.placementFilter === "local" ||
          this.opts.mode === "local");
      const failoverable =
        isFailoverableProviderError(err) ||
        (isLocalChatModelNotFoundError(err) && pickedLocal);
      const canFallback =
        this.stickyDecision === undefined &&
        this.opts.localCloudFallback === true &&
        !this.opts.forceLocal &&
        pickedLocal &&
        first !== undefined &&
        first.reason !== "local_fallback" &&
        first.reason !== "privacy" &&
        failoverable;
      if (!canFallback) throw err;

      let cloudDecision: PickDecision;
      try {
        // Keep hard filters — visionDescribe mid-turn must not land on a
        // non-vision cloud default after a failoverable local error (V-LLM-12).
        cloudDecision = this.opts.router.pickDetailed({
          placementFilter: "cloud",
          ...(this.opts.defaultProviderId !== undefined
            ? { defaultProviderId: this.opts.defaultProviderId }
            : {}),
          autoModelSwitch: false,
          ...(this.opts.requiresTools !== undefined
            ? { requiresTools: this.opts.requiresTools }
            : {}),
          ...(this.opts.requiresVision !== undefined
            ? { requiresVision: this.opts.requiresVision }
            : {}),
          ...(this.opts.minContextTokens !== undefined
            ? { minContextTokens: this.opts.minContextTokens }
            : {}),
        });
      } catch {
        throw err;
      }
      if (cloudDecision.provider.id === provider.id) throw err;

      const fallback: PickDecision = {
        ...cloudDecision,
        reason: "local_fallback",
        placementFilter: first.placementFilter,
        autoModelSwitch: false,
      };
      this.lastDecision = fallback;
      this.stickyDecision = fallback;
      this.opts.onPicked?.(fallback);

      const result = await cloudDecision.provider.complete(req);
      return {
        text: result.text,
        model: result.model,
        providerId: cloudDecision.provider.id,
        ...(result.usage !== undefined ? { usage: result.usage } : {}),
        ...(result.toolCalls !== undefined ? { toolCalls: result.toolCalls } : {}),
      };
    }
  }
}
