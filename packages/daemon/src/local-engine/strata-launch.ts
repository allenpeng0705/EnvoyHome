/**
 * Strata launch argv + plan size helpers (Design §8.5.2 / V-STRATA-3).
 * Peer: ../EnvoyMesh/apps/node/src/envoy-local-strata-engine.ts
 */
import { HOME_STRATA_PORT } from "./ports.js";

export function buildStrataLaunchArgs(opts: {
  family: string;
  model?: string;
  dataDir: string;
  port?: number;
  apiKey: string;
  plan?: boolean;
  stop?: boolean;
}): string[] {
  const args = ["launch"];
  if (opts.stop) {
    args.push("--stop", "--data-dir", opts.dataDir);
    return args;
  }
  args.push("--family", opts.family);
  if (opts.model) args.push("--model", opts.model);
  args.push("--data-dir", opts.dataDir);
  if (opts.plan) {
    args.push("--plan");
    return args;
  }
  const port = opts.port ?? HOME_STRATA_PORT;
  if (port !== HOME_STRATA_PORT) {
    throw new Error(`envoyhome.strata_bad_params: Home Strata port must be ${HOME_STRATA_PORT}`);
  }
  args.push(
    "--port",
    String(port),
    "--access",
    "local",
    "--vision",
    "off",
    "--api-key",
    opts.apiKey,
    "--yes",
  );
  return args;
}

function pickPlanNumber(
  record: Record<string, unknown>,
  keys: string[],
): number | undefined {
  for (const key of keys) {
    const v = record[key];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
  }
  return undefined;
}

function planSizeRecords(record: Record<string, unknown>): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [record];
  const plan = record.plan;
  if (plan && typeof plan === "object") {
    const p = plan as Record<string, unknown>;
    out.push(p);
    for (const nested of ["download", "model"]) {
      const n = p[nested];
      if (n && typeof n === "object") out.push(n as Record<string, unknown>);
    }
  }
  for (const nested of ["download", "model"]) {
    const n = record[nested];
    if (n && typeof n === "object") out.push(n as Record<string, unknown>);
  }
  return out;
}

/** Best-effort planned download size from `strata launch --plan` output. */
export function parseStrataPlanBytes(data: unknown): number | undefined {
  if (!data || typeof data !== "object") return undefined;
  const record = data as Record<string, unknown>;
  for (const candidate of planSizeRecords(record)) {
    const fromBytes = pickPlanNumber(candidate, [
      "downloadBytes",
      "download_bytes",
      "sizeBytes",
      "size_bytes",
      "totalBytes",
      "total_bytes",
      "bytes",
    ]);
    if (fromBytes !== undefined) return fromBytes;
    const fromGb = pickPlanNumber(candidate, [
      "downloadGb",
      "download_gb",
      "sizeGb",
      "size_gb",
      "totalGb",
      "total_gb",
      "gb",
      "modelGb",
      "model_gb",
    ]);
    // Guard: treat values under 512 as GB, not already-bytes.
    if (fromGb !== undefined && fromGb < 512) {
      return Math.round(fromGb * 1024 * 1024 * 1024);
    }
  }
  return undefined;
}
