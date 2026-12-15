// Model routing (Design §8.3). Config-first; auto-switch uses needClass + weighted score.

import type { ModelProvider } from "./provider.js";
import {
  classifyNeedClass,
  type NeedClass,
  type NeedClassRule,
} from "./need-class.js";
import { rankByNeedClass, type ModelProfile } from "./model-score.js";

export type ModelMode = "local" | "cloud" | "mix";
export type PlacementFilter = "any" | "local" | "cloud";
export type Placement = "local" | "cloud";
export type RouteReason =
  | "privacy"
  | "default"
  | "config"
  | "auto_switch"
  | "mode"
  /** Local only soft-fallback to cloud (Design §8.2 / V-LLM-12). */
  | "local_fallback";

export type { NeedClass, NeedClassRule, ModelProfile };

export interface ProviderSlot {
  provider: ModelProvider;
  placement: Placement;
  /** Routing properties for auto-switch scoring (optional). */
  profile?: ModelProfile;
  /** Hard filter: false excludes from the eligible pool (§8.3). Omitted = healthy. */
  healthy?: boolean;
}

export interface MixPolicy {
  /** Compat with home.setModelMode — maps to placementFilter when placementFilter omitted. */
  mode?: ModelMode;
  placementFilter?: PlacementFilter;
  /** Privacy-tagged / sensitive turns must stay on local placement. */
  forceLocal?: boolean;
  /**
   * Under `placementFilter: local` only: if no healthy local, pick cloud default
   * (`reason: local_fallback`). Ignored when `forceLocal` (Design §8.2 / V-LLM-12).
   */
  localCloudFallback?: boolean;
  defaultProviderId?: string;
  /** When true and ≥2 eligible, score by needClass (requires text for classification). */
  autoModelSwitch?: boolean;
  /** Turn text for needClass (auto-switch path). */
  text?: string;
  /** Account rules prepended to the bundled needClass pack. */
  needClassRules?: NeedClassRule[];
  /**
   * Hard capability filters (applied whenever set — not only under auto-switch).
   * `requiresVision` / `requiresTools` need an explicit `true` on the profile
   * (missing ≠ capable) so Local-only vision can soft-fallback (V-LLM-12).
   */
  requiresTools?: boolean;
  requiresVision?: boolean;
  minContextTokens?: number;
}

export interface PickDecision {
  provider: ModelProvider;
  /** Routing profile for the picked slot (tools, context, vision). */
  profile?: ModelProfile;
  reason: RouteReason;
  placementFilter: PlacementFilter;
  autoModelSwitch: boolean;
  eligibleCount: number;
  needClass?: NeedClass;
}

function pickDecision(
  slot: ProviderSlot,
  base: Omit<PickDecision, "provider" | "profile">,
): PickDecision {
  return { ...base, provider: slot.provider, profile: profileOf(slot) };
}

function filterFromMode(mode: ModelMode | undefined): PlacementFilter {
  if (mode === "local") return "local";
  if (mode === "cloud") return "cloud";
  return "any";
}

function profileOf(slot: ProviderSlot): ModelProfile {
  return (
    slot.profile ?? {
      placement: slot.placement,
    }
  );
}

function policyHasHardFilters(policy: MixPolicy): boolean {
  return (
    policy.requiresTools === true ||
    policy.requiresVision === true ||
    policy.minContextTokens !== undefined
  );
}

function passesHardFilters(profile: ModelProfile, policy: MixPolicy): boolean {
  // Explicit true required — unset means not declared capable (visionDescribe).
  if (policy.requiresTools === true && profile.supportsTools !== true) return false;
  if (policy.requiresVision === true && profile.supportsVision !== true) return false;
  if (
    policy.minContextTokens !== undefined &&
    (typeof profile.contextTokens !== "number" ||
      profile.contextTokens < policy.minContextTokens)
  ) {
    return false;
  }
  return true;
}

export class MixRouter {
  private slots: ProviderSlot[] = [];

  /** @deprecated Prefer setPool — kept for tests / gradual migration. */
  constructor(local?: ModelProvider, cloud?: ModelProvider) {
    const slots: ProviderSlot[] = [];
    if (local) slots.push({ provider: local, placement: "local" });
    if (cloud) slots.push({ provider: cloud, placement: "cloud" });
    this.slots = slots;
  }

  setPool(slots: ProviderSlot[]): void {
    this.slots = slots.slice();
  }

  setLocal(p: ModelProvider | undefined): void {
    this.slots = this.slots.filter((s) => s.placement !== "local");
    if (p) this.slots.push({ provider: p, placement: "local" });
  }

  setCloud(p: ModelProvider | undefined): void {
    this.slots = this.slots.filter((s) => s.placement !== "cloud");
    if (p) this.slots.push({ provider: p, placement: "cloud" });
  }

  pickDetailed(policy: MixPolicy): PickDecision {
    const autoModelSwitch = policy.autoModelSwitch === true;
    let placementFilter: PlacementFilter =
      policy.placementFilter ?? filterFromMode(policy.mode);

    if (policy.forceLocal) {
      placementFilter = "local";
    }

    let eligible = this.slots.filter((s) => {
      if (s.healthy === false) return false;
      if (placementFilter === "any") return true;
      return s.placement === placementFilter;
    });

    // Capability gates before soft-fallback / pick (visionDescribe + auto-switch).
    if (policyHasHardFilters(policy)) {
      eligible = eligible.filter((s) => passesHardFilters(profileOf(s), policy));
    }

    // Local only + cloud soft-fallback (not Smart Routing; never under forceLocal).
    if (
      placementFilter === "local" &&
      policy.localCloudFallback === true &&
      !policy.forceLocal &&
      eligible.length === 0
    ) {
      let cloud = this.slots.filter(
        (s) => s.placement === "cloud" && s.healthy !== false,
      );
      if (policyHasHardFilters(policy)) {
        cloud = cloud.filter((s) => passesHardFilters(profileOf(s), policy));
      }
      if (cloud.length === 0) {
        throw new Error("no provider configured");
      }
      const defaultId = policy.defaultProviderId;
      const byDefault = defaultId
        ? cloud.find((s) => s.provider.id === defaultId)
        : undefined;
      return pickDecision(byDefault ?? cloud[0]!, {
        reason: "local_fallback",
        placementFilter,
        autoModelSwitch,
        eligibleCount: cloud.length,
      });
    }

    if (eligible.length === 0) {
      if (policy.forceLocal || placementFilter === "local") {
        throw Object.assign(new Error("envoyhome.privacy_local_unavailable: no local provider"), {
          code: "privacy_local_unavailable",
        });
      }
      throw new Error("no provider configured");
    }

    if (eligible.length === 1) {
      return pickDecision(eligible[0]!, {
        reason: policy.forceLocal ? "privacy" : "config",
        placementFilter,
        autoModelSwitch,
        eligibleCount: 1,
      });
    }

    const defaultId = policy.defaultProviderId;
    const byDefault = defaultId
      ? eligible.find((s) => s.provider.id === defaultId)
      : undefined;

    if (policy.forceLocal) {
      return pickDecision(byDefault ?? eligible[0]!, {
        reason: "privacy",
        placementFilter,
        autoModelSwitch,
        eligibleCount: eligible.length,
      });
    }

    if (autoModelSwitch && policy.text !== undefined) {
      const needClass = classifyNeedClass(policy.text, policy.needClassRules ?? []);
      const filtered = eligible.filter((s) => passesHardFilters(profileOf(s), policy));
      if (filtered.length === 0) {
        throw new Error("no provider configured");
      }
      if (filtered.length === 1) {
        return pickDecision(filtered[0]!, {
          reason: "auto_switch",
          placementFilter,
          autoModelSwitch,
          eligibleCount: filtered.length,
          needClass,
        });
      }
      const ranked = rankByNeedClass(
        needClass,
        filtered.map((s) => ({ item: s, profile: profileOf(s) })),
      );
      const best = ranked[0]!;
      return pickDecision(best.item, {
        reason: "auto_switch",
        placementFilter,
        autoModelSwitch,
        eligibleCount: filtered.length,
        needClass,
      });
    }

    // Auto-switch on but no text yet — stay on default until complete() supplies text.
    if (autoModelSwitch) {
      return pickDecision(byDefault ?? eligible[0]!, {
        reason: "default",
        placementFilter,
        autoModelSwitch,
        eligibleCount: eligible.length,
      });
    }

    if (byDefault) {
      return pickDecision(byDefault, {
        reason: "default",
        placementFilter,
        autoModelSwitch,
        eligibleCount: eligible.length,
      });
    }

    // Compat: mix without default historically preferred cloud.
    if ((policy.mode === "mix" || placementFilter === "any") && !defaultId) {
      const cloud = eligible.find((s) => s.placement === "cloud");
      if (cloud) {
        return pickDecision(cloud, {
          reason: "mode",
          placementFilter,
          autoModelSwitch,
          eligibleCount: eligible.length,
        });
      }
    }

    return pickDecision(eligible[0]!, {
      reason: "default",
      placementFilter,
      autoModelSwitch,
      eligibleCount: eligible.length,
    });
  }

  /**
   * Choose a provider. Privacy-tagged turns (forceLocal) require local placement.
   * mode=cloud with forceLocal ⇒ fail closed (caller maps to privacy_local_unavailable).
   */
  pick(policy: MixPolicy): ModelProvider {
    return this.pickDetailed(policy).provider;
  }
}
