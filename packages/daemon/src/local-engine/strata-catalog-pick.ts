/**
 * Strata quant selection (peer: setup.py MODELS / MEMORY_TIERS / family fit tables).
 * Picks the best Strata `--model` for this machine; never invents names.
 */
import type { HomeLocalHardwareInfo } from "./hw.js";

const GB = 1024 * 1024 * 1024;

export interface StrataQuantChoice {
  model: string;
  /** Planned download size (bytes). */
  approxBytes: number;
  /** Minimum effective memory tier (bytes) for a comfortable fit. */
  minEffectiveMemoryBytes: number;
}

interface QuantRow {
  model: string;
  downloadGb: number;
  ramGb: number;
}

/** Largest quant whose `ramGb` tier still fits `ramGbAvail`; else smallest (Strata may run slower). */
function pickBestFittingQuant(quants: readonly QuantRow[], ramGbAvail: number): QuantRow {
  const sorted = [...quants].sort((a, b) => a.ramGb - b.ramGb);
  let pick = sorted[0]!;
  for (const q of sorted) {
    if (ramGbAvail >= q.ramGb) pick = q;
  }
  return pick;
}

function rowToChoice(row: QuantRow): StrataQuantChoice {
  return {
    model: row.model,
    approxBytes: Math.round(row.downloadGb * GB),
    minEffectiveMemoryBytes: Math.round(row.ramGb * GB),
  };
}

/** setup.py MODELS + MEMORY_TIERS (qwen family). */
const QWEN_QUANTS: readonly QuantRow[] = [
  { model: "Q2_0", downloadGb: 66.4, ramGb: 48 },
  { model: "IQ2_XS", downloadGb: 68.0, ramGb: 48 },
  { model: "IQ3_XXS", downloadGb: 75.8, ramGb: 60 },
  { model: "IQ3_S", downloadGb: 83.6, ramGb: 62 },
];

const CODER_QUANTS: readonly QuantRow[] = [
  { model: "IQ1_M", downloadGb: 58.4, ramGb: 32 },
];

/** strata_control/inkling_fit.py BUILDS (native .strata). */
const INKLING_QUANTS: readonly QuantRow[] = [
  { model: "SQ-10", downloadGb: 10.47, ramGb: 12 },
  { model: "SQ-15", downloadGb: 14.35, ramGb: 16 },
  { model: "SQ-20", downloadGb: 19.37, ramGb: 20 },
];

/** hy4_family BUILDS file_gb / tier copy. */
const HY4_QUANTS: readonly QuantRow[] = [
  { model: "SQ-64", downloadGb: 62.03, ramGb: 64 },
  { model: "SQ-96", downloadGb: 89.58, ramGb: 96 },
  { model: "SQ-128", downloadGb: 113.65, ramGb: 128 },
];

/** OWN_PATH qwen36 sizes (Unsloth MTP GGUF). */
const QWEN36_QUANTS: readonly QuantRow[] = [
  { model: "UD-Q4_K_XL", downloadGb: 22.85, ramGb: 32 },
  { model: "UD-Q6_K_XL", downloadGb: 32.61, ramGb: 40 },
  { model: "Q8_0", downloadGb: 37.8, ramGb: 48 },
];

const PICKERS: Record<string, readonly QuantRow[]> = {
  "inkling-2-mini": INKLING_QUANTS,
  "qwen3.8-flash-next": QWEN_QUANTS,
  "qwen3.8-flash-next-coder": CODER_QUANTS,
  "hy4-flash": HY4_QUANTS,
  "qwen3.6-35b-a3b": QWEN36_QUANTS,
};

export function pickHomeStrataQuant(
  catalogId: string,
  hardware: Pick<HomeLocalHardwareInfo, "effectiveMemoryBytes">,
): StrataQuantChoice | undefined {
  const table = PICKERS[catalogId];
  if (!table || table.length === 0) return undefined;
  const ramGbAvail = hardware.effectiveMemoryBytes / GB;
  if (!Number.isFinite(ramGbAvail) || ramGbAvail <= 0) {
    return rowToChoice(pickBestFittingQuant(table, 0));
  }
  return rowToChoice(pickBestFittingQuant(table, ramGbAvail));
}

export interface HomeStrataLaunchSpec {
  catalogId: string;
  /** Strata CLI `--family`. */
  family: string;
  /** Strata CLI `--model` quant/size id. */
  model: string;
  approxBytes: number;
  minEffectiveMemoryBytes: number;
}

/** Catalog id → CLI launch target for this hardware. */
export function resolveHomeStrataLaunchSpec(
  catalogId: string,
  cliFamily: string,
  hardware: Pick<HomeLocalHardwareInfo, "effectiveMemoryBytes">,
): HomeStrataLaunchSpec | undefined {
  const quant = pickHomeStrataQuant(catalogId, hardware);
  if (!quant) return undefined;
  return {
    catalogId,
    family: cliFamily,
    model: quant.model,
    approxBytes: quant.approxBytes,
    minEffectiveMemoryBytes: quant.minEffectiveMemoryBytes,
  };
}