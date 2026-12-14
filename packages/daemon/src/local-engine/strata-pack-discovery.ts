/**
 * Discover Strata packs on disk (installed + partial) for multi-pack UI.
 * Primary: `strata models list --installed --install-dir …` (run configs live in STRATA_HOME).
 * Fallback: scan `models/` under the data dir (partial downloads, CLI timeout).
 */
import { readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  pickHighestStrataQuant,
  pickInstalledStrataLaunchQuant,
  strataLaunchQuantFromInstalledModelId,
} from "./strata-catalog-pick.js";
import { HOME_STRATA_CATALOG } from "./strata-catalog.js";
import { runStrataCli } from "./strata-cli.js";

/** Count as on-disk even when incomplete (~50 MB .part / shard progress). */
export const STRATA_PARTIAL_PACK_MIN_BYTES = 50 * 1024 * 1024;

export type StrataPackDiskState = "ready" | "partial";

export type StrataInstalledModelRow = { id: string; ready: boolean };

export interface StrataPackDiscoveryResult {
  map: Map<string, StrataPackDiskState>;
  installedModels: StrataInstalledModelRow[];
  /** True when `strata models list --installed` returned success. */
  modelsListOk: boolean;
}

const FOLDER_HINTS: readonly { pattern: RegExp; catalogId: string }[] = [
  { pattern: /inkling/i, catalogId: "inkling-2-mini" },
  { pattern: /^coder|\/coder|coder-/i, catalogId: "qwen3.8-flash-next-coder" },
  { pattern: /hy4/i, catalogId: "hy4-flash" },
  { pattern: /qwen36|qwen3\.6|35b-a3b/i, catalogId: "qwen3.6-35b-a3b" },
  { pattern: /qwen|flash.?next|iq[0-9_]|q2_0/i, catalogId: "qwen3.8-flash-next" },
];

function catalogIdFromToken(token: string): string | undefined {
  const t = token.trim().toLowerCase();
  if (!t) return undefined;
  for (const row of HOME_STRATA_CATALOG) {
    if (row.id.toLowerCase() === t || row.family.toLowerCase() === t) return row.id;
  }
  for (const hint of FOLDER_HINTS) {
    if (hint.pattern.test(t)) return hint.catalogId;
  }
  return undefined;
}

/** `ready` wins; `partial` never overwrites `ready` (CLI beats byte scan). */
function mergeDiskState(
  map: Map<string, StrataPackDiskState>,
  catalogId: string,
  state: StrataPackDiskState,
): void {
  const prev = map.get(catalogId);
  if (state === "ready") {
    map.set(catalogId, "ready");
    return;
  }
  if (state === "partial" && prev !== "ready") {
    map.set(catalogId, "partial");
  }
}

function parseModelsListPayload(data: unknown): unknown[] {
  if (!data || typeof data !== "object") return [];
  const rec = data as Record<string, unknown>;
  if (Array.isArray(rec.models)) return rec.models;
  const inner = rec.data;
  if (inner && typeof inner === "object" && Array.isArray((inner as { models?: unknown }).models)) {
    return (inner as { models: unknown[] }).models;
  }
  return [];
}

/** Distinguish a real `models list` payload from generic `{"ok":true}` CLI noise. */
export function isStrataModelsListPayload(data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const rec = data as Record<string, unknown>;
  if (rec.scope === "local_run_configs") return true;
  if (typeof rec.model_count === "number") return true;
  if (Array.isArray(rec.models)) return true;
  const inner = rec.data;
  if (inner && typeof inner === "object") {
    const nested = inner as Record<string, unknown>;
    if (nested.scope === "local_run_configs") return true;
    if (typeof nested.model_count === "number") return true;
    if (Array.isArray(nested.models)) return true;
  }
  return false;
}

export function catalogIdsFromStrataModelRecord(
  entry: Record<string, unknown>,
): Array<{ catalogId: string; state: StrataPackDiskState }> {
  const out: Array<{ catalogId: string; state: StrataPackDiskState }> = [];
  const componentOk = entry.component_status === "present";
  const missing = Array.isArray(entry.missing) ? entry.missing.length : 0;
  const partial = !componentOk || missing > 0;

  const id = typeof entry.id === "string" ? entry.id : "";
  const name = typeof entry.name === "string" ? entry.name : "";
  const baseFamily =
    typeof entry.base_family === "string" ? entry.base_family : undefined;
  const hay = `${id}\n${name}\n${baseFamily ?? ""}`.toLowerCase();

  if (hay.includes("coder")) {
    out.push({ catalogId: "qwen3.8-flash-next-coder", state: partial ? "partial" : "ready" });
    return out;
  }

  for (const hint of FOLDER_HINTS) {
    if (hint.catalogId === "qwen3.8-flash-next-coder") continue;
    if (hint.pattern.test(hay)) {
      out.push({ catalogId: hint.catalogId, state: partial ? "partial" : "ready" });
      return out;
    }
  }

  const slash = id.split("/")[0];
  const fromSlash = slash ? catalogIdFromToken(slash) : undefined;
  if (fromSlash) {
    out.push({ catalogId: fromSlash, state: partial ? "partial" : "ready" });
  }
  return out;
}

async function dirSizeBytes(dir: string): Promise<number> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const ent of entries) {
    const p = join(dir, ent.name);
    try {
      if (ent.isDirectory()) total += await dirSizeBytes(p);
      else if (ent.isFile()) total += (await stat(p)).size;
    } catch {
      /* rotated part file */
    }
  }
  return total;
}

/** Scan `<dataDir>/models` folder names + `.part` siblings (no CLI). */
export async function scanStrataDataDirForPacks(
  dataDir: string,
  minPartialBytes = STRATA_PARTIAL_PACK_MIN_BYTES,
): Promise<Map<string, StrataPackDiskState>> {
  const map = new Map<string, StrataPackDiskState>();
  const modelsRoot = join(dataDir, "models");
  let entries;
  try {
    entries = await readdir(modelsRoot, { withFileTypes: true });
  } catch {
    return map;
  }
  for (const ent of entries) {
    const catalogId = catalogIdFromToken(ent.name);
    if (!catalogId) continue;
    const p = join(modelsRoot, ent.name);
    let bytes = 0;
    try {
      if (ent.isDirectory()) bytes = await dirSizeBytes(p);
      else if (ent.isFile()) bytes = (await stat(p)).size;
    } catch {
      continue;
    }
    if (bytes < minPartialBytes) continue;
    mergeDiskState(map, catalogId, "partial");
  }

  try {
    const rootEntries = await readdir(dataDir, { withFileTypes: true });
    for (const ent of rootEntries) {
      if (ent.name === "models") continue;
      const catalogId = catalogIdFromToken(ent.name);
      if (!catalogId) continue;
      const p = join(dataDir, ent.name);
      const bytes = ent.isDirectory()
        ? await dirSizeBytes(p)
        : (await stat(p)).size;
      if (bytes >= minPartialBytes) mergeDiskState(map, catalogId, "partial");
    }
  } catch {
    /* ignore */
  }

  return map;
}

async function walkModelWeightFiles(
  dir: string,
  visit: (filePath: string, bytes: number) => void | Promise<void>,
): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    const p = join(dir, ent.name);
    try {
      if (ent.isDirectory()) {
        await walkModelWeightFiles(p, visit);
        continue;
      }
      if (!ent.isFile()) continue;
      if (!/\.(strata|gguf)$/i.test(ent.name)) continue;
      const bytes = (await stat(p)).size;
      await visit(p, bytes);
    } catch {
      /* ignore */
    }
  }
}

/**
 * When run configs are missing, infer `--model` from large `.strata` / `.gguf` files
 * under `<dataDir>/models/` (Inkling-2-Mini-SQ-10.strata, …).
 */
export async function scanStrataDataDirForReadyQuant(
  catalogId: string,
  dataDir: string,
  minBytes = STRATA_PARTIAL_PACK_MIN_BYTES,
): Promise<string | undefined> {
  const modelsRoot = join(dataDir, "models");
  const found = new Set<string>();
  await walkModelWeightFiles(modelsRoot, (filePath, bytes) => {
    if (bytes < minBytes) return;
    const rel = filePath.slice(modelsRoot.length + 1);
    const pathCatalog =
      catalogIdFromToken(rel.split("/")[0] ?? "") ??
      catalogIdFromToken(basename(filePath));
    if (pathCatalog && pathCatalog !== catalogId) return;
    const stem = basename(filePath);
    const q = strataLaunchQuantFromInstalledModelId(catalogId, stem);
    if (q) found.add(q);
  });
  return pickHighestStrataQuant(catalogId, found);
}

export async function listStrataInstalledModels(opts: {
  cliPath: string;
  /** Folder with `strata-*.json` run configs (STRATA_HOME). */
  installDir: string;
  env?: Record<string, string>;
}): Promise<{ models: StrataInstalledModelRow[]; ok: boolean }> {
  const result = await runStrataCli(
    opts.cliPath,
    ["models", "list", "--installed", "--install-dir", opts.installDir],
    {
      timeoutMs: 90_000,
      ...(opts.env ? { env: opts.env } : {}),
    },
  );
  if (!result.ok || !isStrataModelsListPayload(result.data)) {
    return { models: [], ok: false };
  }
  const models = parseModelsListPayload(result.data);
  const out: StrataInstalledModelRow[] = [];
  for (const raw of models) {
    if (!raw || typeof raw !== "object") continue;
    const rec = raw as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    if (!id) continue;
    const componentOk = rec.component_status === "present";
    const missing = Array.isArray(rec.missing) ? rec.missing.length : 0;
    out.push({ id, ready: componentOk && missing === 0 });
  }
  return { models: out, ok: true };
}

export async function discoverStrataPacksOnDisk(opts: {
  cliPath?: string;
  dataDir: string;
  /** Run-config folder; defaults to `dataDir` when omitted. */
  installDir?: string;
  env?: Record<string, string>;
  minPartialBytes?: number;
  /** Skip CLI when discovery cache already holds a fresh list. */
  installedModels?: StrataInstalledModelRow[];
  modelsListOk?: boolean;
}): Promise<StrataPackDiscoveryResult> {
  const map = new Map<string, StrataPackDiskState>();
  const minPartial = opts.minPartialBytes ?? STRATA_PARTIAL_PACK_MIN_BYTES;
  const installDir = opts.installDir ?? opts.dataDir;

  let installedModels = opts.installedModels ?? [];
  let modelsListOk = opts.modelsListOk === true;

  if (opts.cliPath && opts.installedModels === undefined) {
    const listed = await listStrataInstalledModels({
      cliPath: opts.cliPath,
      installDir,
      ...(opts.env ? { env: opts.env } : {}),
    });
    installedModels = listed.models;
    modelsListOk = listed.ok;
    if (listed.ok) {
      for (const raw of installedModels) {
        const pseudo = {
          id: raw.id,
          component_status: raw.ready ? "present" : "missing_or_invalid",
          missing: raw.ready ? [] : ["pending"],
        };
        for (const row of catalogIdsFromStrataModelRecord(pseudo)) {
          mergeDiskState(map, row.catalogId, row.state);
        }
      }
    }
  } else if (opts.installedModels) {
    for (const raw of installedModels) {
      const pseudo = {
        id: raw.id,
        component_status: raw.ready ? "present" : "missing_or_invalid",
        missing: raw.ready ? [] : ["pending"],
      };
      for (const row of catalogIdsFromStrataModelRecord(pseudo)) {
        mergeDiskState(map, row.catalogId, row.state);
      }
    }
  }

  const scanned = await scanStrataDataDirForPacks(opts.dataDir, minPartial);
  for (const [id, state] of scanned) {
    mergeDiskState(map, id, state);
  }

  return { map, installedModels, modelsListOk };
}

/** Ready Strata `--model` quant for one catalog family (configs, then weight files). */
export async function resolveInstalledStrataLaunchQuant(opts: {
  cliPath?: string;
  catalogId: string;
  installDir: string;
  dataDir: string;
  env?: Record<string, string>;
  installedModels?: StrataInstalledModelRow[];
}): Promise<string | undefined> {
  let models = opts.installedModels;
  if (!models && opts.cliPath) {
    const listed = await listStrataInstalledModels({
      cliPath: opts.cliPath,
      installDir: opts.installDir,
      ...(opts.env ? { env: opts.env } : {}),
    });
    models = listed.models;
  }
  const fromConfigs = pickInstalledStrataLaunchQuant(
    opts.catalogId,
    models ?? [],
  );
  if (fromConfigs) return fromConfigs;
  return scanStrataDataDirForReadyQuant(opts.catalogId, opts.dataDir);
}