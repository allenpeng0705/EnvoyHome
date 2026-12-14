/** Default MixRouter scoring fields for Home-managed local engines (§8.3). */

import { basename } from "node:path";
import { getHomeLocalCatalogModelByFileName } from "./catalog.js";
import { getHomeStrataCatalogFamily } from "./strata-catalog.js";

export interface LocalRoutingProfile {
  paramCountB?: number;
  capabilityRank?: number;
  contextTokens?: number;
  latencyClass?: "fast" | "standard" | "slow";
  supportsTools?: boolean;
  supportsVision?: boolean;
}

export function strataRoutingProfile(familyId: string): LocalRoutingProfile {
  const family = getHomeStrataCatalogFamily(familyId);
  const tags = family?.tags ?? [];
  if (tags.includes("large") || familyId.includes("35b")) {
    return {
      paramCountB: 35,
      capabilityRank: 92,
      contextTokens: 128_000,
      latencyClass: "slow",
      supportsTools: true,
      supportsVision: false,
    };
  }
  if (tags.includes("small") || familyId.includes("inkling")) {
    return {
      paramCountB: 3,
      capabilityRank: 40,
      contextTokens: 32_768,
      latencyClass: "fast",
      supportsTools: true,
      supportsVision: false,
    };
  }
  if (tags.includes("coder")) {
    return {
      paramCountB: 8,
      capabilityRank: 72,
      contextTokens: 128_000,
      latencyClass: "standard",
      supportsTools: true,
      supportsVision: false,
    };
  }
  return {
    paramCountB: 8,
    capabilityRank: 65,
    contextTokens: 128_000,
    latencyClass: "fast",
    supportsTools: true,
    supportsVision: false,
  };
}

function parseParamBFromToken(raw: string): number | undefined {
  const m = raw.toLowerCase().match(/(\d+(?:\.\d+)?)\s*b\b/);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}

export function homeLlamaRoutingProfile(input: {
  modelPath?: string;
  modelAlias?: string;
}): LocalRoutingProfile {
  const file = input.modelPath?.trim()
    ? basename(input.modelPath.trim())
    : undefined;
  if (file) {
    const curated = getHomeLocalCatalogModelByFileName(file);
    if (curated) {
      const paramCountB = parseParamBFromToken(curated.sizeClass);
      const small = paramCountB !== undefined && paramCountB <= 2;
      return {
        ...(paramCountB !== undefined ? { paramCountB } : { paramCountB: 8 }),
        capabilityRank: small ? 35 : paramCountB !== undefined && paramCountB >= 8 ? 70 : 50,
        contextTokens: 32_768,
        latencyClass: small ? "fast" : "standard",
        supportsTools: true,
        supportsVision: false,
      };
    }
  }
  const alias = input.modelAlias?.trim() || "";
  const fromAlias = parseParamBFromToken(alias);
  if (fromAlias !== undefined) {
    return {
      paramCountB: fromAlias,
      capabilityRank: fromAlias <= 2 ? 35 : fromAlias >= 8 ? 68 : 50,
      contextTokens: 32_768,
      latencyClass: fromAlias <= 2 ? "fast" : "standard",
      supportsTools: true,
      supportsVision: false,
    };
  }
  return {
    paramCountB: 8,
    capabilityRank: 55,
    contextTokens: 32_768,
    latencyClass: "standard",
    supportsTools: true,
    supportsVision: false,
  };
}