/**
 * Curated Strata family catalog (Design §8.5.2).
 * Peer: ../EnvoyMesh/apps/node/src/envoy-local-strata-catalog.ts
 *
 * Human rows here; Strata `--family` / `--model` come from `strata-catalog-pick.ts`
 * using setup.py tiers (never display titles like `Qwen3.8-Flash-Next` as `--family`).
 */
import type { HomeLocalHardwareInfo } from "./hw.js";
import {
  pickHomeStrataQuant,
  resolveHomeStrataLaunchSpec,
  type HomeStrataLaunchSpec,
} from "./strata-catalog-pick.js";

export type { HomeStrataLaunchSpec, StrataQuantChoice } from "./strata-catalog-pick.js";
export { pickHomeStrataQuant, resolveHomeStrataLaunchSpec } from "./strata-catalog-pick.js";

export type HomeStrataFit = "fits" | "tight" | "does-not-fit";

export interface HomeStrataCatalogFamily {
  id: string;
  /**
   * Strata CLI family id (`setup.py --family`: `qwen`, `coder`, `inkling-2-mini`, …).
   */
  family: string;
  label: string;
  description: string;
  tags: string[];
}

/** Wire / UI entry: base row + hardware-picked quant and fit. */
export interface HomeStrataCatalogEntry extends HomeStrataCatalogFamily {
  model: string;
  approxBytes: number;
  minEffectiveMemoryBytes: number;
  fit: HomeStrataFit;
  /** Pack on disk in strata-data (multi-pack installs). */
  installed?: boolean;
  /** `ready` = Strata reports complete components; `partial` = scan / incomplete. */
  packState?: "ready" | "partial";
}

export const HOME_STRATA_CATALOG: readonly HomeStrataCatalogFamily[] = [
  {
    id: "inkling-2-mini",
    family: "inkling-2-mini",
    label: "Inkling 2 Mini",
    description:
      "Thinking Machines MoE — Strata picks SQ-10 / SQ-15 / SQ-20 for your memory.",
    tags: ["small", "modest-tier"],
  },
  {
    id: "qwen3.8-flash-next",
    family: "qwen",
    label: "Qwen 3.8 Flash Next",
    description:
      "General-purpose Flash Next — Strata picks IQ2_XS…IQ3_S from your memory tier.",
    tags: ["general", "flash-next"],
  },
  {
    id: "qwen3.8-flash-next-coder",
    family: "coder",
    label: "Qwen 3.8 Flash Next Coder",
    description:
      "ISTA-DASLab expert-pruned Flash Next for code (IQ1_M; ~58 GB download; ~32 GB RAM tier).",
    tags: ["coder", "32gb-tier"],
  },
  {
    id: "hy4-flash",
    family: "hy4-flash",
    label: "Hy4 Flash",
    description:
      "Tencent Hy4-Flash .strata — Strata picks SQ-64 / SQ-96 / SQ-128 for your RAM.",
    tags: ["general", "workstation"],
  },
  {
    id: "qwen3.6-35b-a3b",
    family: "qwen36",
    label: "Qwen 3.6 35B A3B",
    description:
      "35B MoE with MTP — Strata picks UD-Q4_K_XL / UD-Q6_K_XL / Q8_0 for your memory.",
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
  minEffectiveMemoryBytes: number,
  hardware: Pick<HomeLocalHardwareInfo, "effectiveMemoryBytes">,
): HomeStrataFit {
  const mem = hardware.effectiveMemoryBytes;
  if (!Number.isFinite(mem) || mem <= 0) return "does-not-fit";
  if (mem >= minEffectiveMemoryBytes * TIGHT_FACTOR) return "fits";
  if (mem >= minEffectiveMemoryBytes) return "tight";
  return "does-not-fit";
}

export function materializeHomeStrataCatalogEntry(
  base: HomeStrataCatalogFamily,
  hardware: Pick<HomeLocalHardwareInfo, "effectiveMemoryBytes">,
): HomeStrataCatalogEntry {
  const quant =
    pickHomeStrataQuant(base.id, hardware) ??
    ({
      model: "",
      approxBytes: 0,
      minEffectiveMemoryBytes: Number.MAX_SAFE_INTEGER,
    } as const);
  return {
    ...base,
    model: quant.model,
    approxBytes: quant.approxBytes,
    minEffectiveMemoryBytes: quant.minEffectiveMemoryBytes,
    fit: classifyHomeStrataFit(quant.minEffectiveMemoryBytes, hardware),
  };
}

export function listHomeStrataCatalogWithFit(
  hardware: Pick<HomeLocalHardwareInfo, "effectiveMemoryBytes">,
): HomeStrataCatalogEntry[] {
  return HOME_STRATA_CATALOG.map((family) =>
    materializeHomeStrataCatalogEntry(family, hardware),
  );
}

/** Conservative catalog-wide minimum RAM for health checks (smallest offered quant). */
export function homeStrataCatalogFloorBytes(catalogId: string): number | undefined {
  const q = pickHomeStrataQuant(catalogId, { effectiveMemoryBytes: 0 });
  return q?.minEffectiveMemoryBytes;
}