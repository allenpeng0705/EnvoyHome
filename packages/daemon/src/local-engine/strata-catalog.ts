/**
 * Curated Strata family catalog (Design §8.5.2).
 * Peer: ../EnvoyMesh/apps/node/src/envoy-local-strata-catalog.ts
 */
import type { HomeLocalHardwareInfo } from "./hw.js";

const GB = 1024 * 1024 * 1024;

export type HomeStrataFit = "fits" | "tight" | "does-not-fit";

export interface HomeStrataCatalogFamily {
  id: string;
  /** Passed to `strata launch --family`. */
  family: string;
  /** Optional `strata launch --model`. */
  model?: string;
  label: string;
  description: string;
  approxBytes: number;
  minEffectiveMemoryBytes: number;
  tags: string[];
}

export interface HomeStrataCatalogEntry extends HomeStrataCatalogFamily {
  fit: HomeStrataFit;
}

export const HOME_STRATA_CATALOG: readonly HomeStrataCatalogFamily[] = [
  {
    id: "inkling-2-mini",
    family: "Inkling-2-Mini",
    label: "Inkling 2 Mini",
    description: "Smallest Strata pack — fast on modest machines.",
    approxBytes: 10 * GB,
    minEffectiveMemoryBytes: 6 * GB,
    tags: ["small", "6gb-tier"],
  },
  {
    id: "qwen3.8-flash-next",
    family: "Qwen3.8-Flash-Next",
    label: "Qwen 3.8 Flash Next",
    description: "General-purpose chat and reasoning.",
    approxBytes: 15 * GB,
    minEffectiveMemoryBytes: 12 * GB,
    tags: ["general", "12gb-tier"],
  },
  {
    id: "qwen3.8-flash-next-coder",
    family: "Qwen3.8-Flash-Next",
    model: "Coder",
    label: "Qwen 3.8 Flash Next Coder",
    description: "Code-focused variant of Flash Next.",
    approxBytes: 15 * GB,
    minEffectiveMemoryBytes: 12 * GB,
    tags: ["coder", "12gb-tier"],
  },
  {
    id: "hy4-flash",
    family: "Hy4-Flash",
    label: "Hy4 Flash",
    description: "Larger general model for well-equipped machines.",
    approxBytes: 20 * GB,
    minEffectiveMemoryBytes: 16 * GB,
    tags: ["general", "16gb-tier"],
  },
  {
    id: "qwen3.6-35b-a3b",
    family: "Qwen3.6-35B-A3B",
    label: "Qwen 3.6 35B A3B",
    description: "Largest Strata pack — desktop workstations only.",
    approxBytes: 30 * GB,
    minEffectiveMemoryBytes: 32 * GB,
    tags: ["large", "32gb-tier"],
  },
];

export function getHomeStrataCatalogFamily(
  id: string,
): HomeStrataCatalogFamily | undefined {
  return HOME_STRATA_CATALOG.find((f) => f.id === id);
}

const TIGHT_FACTOR = 1.25;

export function classifyHomeStrataFit(
  family: HomeStrataCatalogFamily,
  hardware: Pick<HomeLocalHardwareInfo, "effectiveMemoryBytes">,
): HomeStrataFit {
  const mem = hardware.effectiveMemoryBytes;
  if (!Number.isFinite(mem) || mem <= 0) return "does-not-fit";
  if (mem >= family.minEffectiveMemoryBytes * TIGHT_FACTOR) return "fits";
  if (mem >= family.minEffectiveMemoryBytes) return "tight";
  return "does-not-fit";
}

export function listHomeStrataCatalogWithFit(
  hardware: Pick<HomeLocalHardwareInfo, "effectiveMemoryBytes">,
): HomeStrataCatalogEntry[] {
  return HOME_STRATA_CATALOG.map((family) => ({
    ...family,
    fit: classifyHomeStrataFit(family, hardware),
  }));
}
