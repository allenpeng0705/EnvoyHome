/** Runtime health for enabled local providers (Design §8.2 / V-LLM-12). */

import { readFile } from "node:fs/promises";
import type { HomePaths } from "../home-paths.js";
import type { ProviderRecord } from "../providers-store.js";
import {
  HOME_LOCAL_PROVIDER_ID,
  HOME_STRATA_PROVIDER_ID,
} from "./ports.js";
import { getHomeStrataCatalogFamily } from "./strata-catalog.js";
import { modelMatchesStrataFamily } from "./strata-service.js";

export interface LocalHealthContext {
  paths: HomePaths;
  secret?: string;
  /** Home llama :18792 held by a foreign process. */
  localEngineBorrowed?: boolean;
  /** Strata :18794 held by a foreign process. */
  strataBorrowed?: boolean;
  /** Injected fetch for tests. */
  fetchImpl?: typeof fetch;
}

interface ModelsProbe {
  ok: boolean;
  firstModelId?: string;
  modelCount: number;
}

async function probeModelsEndpoint(
  baseUrl: string,
  secret: string | undefined,
  fetchImpl: typeof fetch,
): Promise<ModelsProbe> {
  const root = baseUrl.replace(/\/+$/, "");
  const url = root.endsWith("/v1") ? `${root}/models` : `${root}/v1/models`;
  try {
    const res = await fetchImpl(url, {
      ...(secret?.trim()
        ? { headers: { authorization: `Bearer ${secret.trim()}` } }
        : {}),
      signal: AbortSignal.timeout(2_500),
    });
    if (res.status === 503) {
      return { ok: false, modelCount: 0 };
    }
    if (!res.ok) {
      return { ok: false, modelCount: 0 };
    }
    const body = (await res.json()) as { data?: Array<{ id?: unknown }> };
    const data = Array.isArray(body.data) ? body.data : [];
    let firstModelId: string | undefined;
    for (const row of data) {
      if (typeof row?.id === "string" && row.id.trim()) {
        firstModelId = row.id.trim();
        break;
      }
    }
    return { ok: true, modelCount: data.length, ...(firstModelId ? { firstModelId } : {}) };
  } catch {
    return { ok: false, modelCount: 0 };
  }
}

async function readStrataActiveFamilyId(
  paths: HomePaths,
): Promise<string | undefined> {
  try {
    const raw = await readFile(paths.localEngineStrataConfigJson, "utf8");
    const parsed = JSON.parse(raw) as { activeFamilyId?: unknown };
    return typeof parsed.activeFamilyId === "string"
      ? parsed.activeFamilyId.trim()
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * True when the local sidecar can serve chat for the configured pack.
 * Fails closed on borrowed ports, empty /v1/models, and Strata family mismatch.
 */
export async function evaluateLocalProviderHealthy(
  rec: ProviderRecord,
  ctx: LocalHealthContext,
): Promise<boolean> {
  if (rec.id === HOME_LOCAL_PROVIDER_ID && ctx.localEngineBorrowed === true) {
    return false;
  }
  if (rec.id === HOME_STRATA_PROVIDER_ID && ctx.strataBorrowed === true) {
    return false;
  }
  const base = (rec.baseUrl ?? "").trim();
  if (!base) return false;

  const fetchImpl = ctx.fetchImpl ?? fetch;
  const probe = await probeModelsEndpoint(base, ctx.secret, fetchImpl);
  if (!probe.ok) return false;
  if (probe.modelCount === 0 || !probe.firstModelId) {
    return false;
  }

  if (rec.id === HOME_STRATA_PROVIDER_ID) {
    const familyId = await readStrataActiveFamilyId(ctx.paths);
    const family = familyId ? getHomeStrataCatalogFamily(familyId) : undefined;
    if (family && !modelMatchesStrataFamily(probe.firstModelId, family)) {
      return false;
    }
  }

  return true;
}