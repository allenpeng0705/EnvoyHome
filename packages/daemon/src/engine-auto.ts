/**
 * Oasis auto engine select (Design §9.5f.1 / V-OUT-34).
 * personal/remote never use these helpers for engine choice.
 */

import { registerResetHook } from "@envoyhome/test-utils";
import { probeOasisRuntime } from "./browser-oasis.js";

export type ExtractBackendChoice = "auto" | "fetch" | "oasis";
export type EffectiveExtractBackend = "fetch" | "oasis";

export type SerpBrowserEngineChoice = "auto" | "oasis";
export type EffectiveSerpBrowserEngine = "oasis";

export type ManagedEngineChoice = "auto" | "oasis";
export type EffectiveManagedEngine = "oasis";

/** Shared headless engine id for SERP + managed. */
export type HeadlessEngine = "oasis";

export function isExtractBackendChoice(v: unknown): v is ExtractBackendChoice {
  return v === "auto" || v === "fetch" || v === "oasis";
}

export function isSerpBrowserEngineChoice(v: unknown): v is SerpBrowserEngineChoice {
  return v === "auto" || v === "oasis";
}

export function isManagedEngineChoice(v: unknown): v is ManagedEngineChoice {
  return v === "auto" || v === "oasis";
}

export type EngineReadiness = {
  /** Oasis SDK available + Node --experimental-vm-modules + supported platform. */
  oasisReady?: boolean;
};

/** Test inject — when set, probeEngineReadiness / applyReadinessOverride use this. */
let readinessOverrideForTests: EngineReadiness | null = null;

export function __setEngineReadinessForTests(r: EngineReadiness | null): void {
  readinessOverrideForTests = r;
}

export function __resetEngineReadinessForTests(): void {
  readinessOverrideForTests = null;
}

registerResetHook(() => {
  __resetEngineReadinessForTests();
});

/**
 * Merge live probes with optional test override (Status for getPublicConfig).
 */
export function applyReadinessOverride(
  live: EngineReadiness,
): EngineReadiness {
  return readinessOverrideForTests
    ? { ...readinessOverrideForTests }
    : live;
}

/** Test inject / shared probes. */
export async function probeEngineReadiness(
  opts?: {
    probeOasis?: () => Promise<{ status: "ready" | "missing" }>;
  },
): Promise<EngineReadiness> {
  if (readinessOverrideForTests) {
    return { ...readinessOverrideForTests };
  }
  const oasis = opts?.probeOasis
    ? await opts.probeOasis()
    : await probeOasisRuntime();
  return { oasisReady: oasis.status === "ready" };
}

/**
 * Dig / web_extract: auto → Oasis if ready else fetch.
 * Forced Oasis still returns "oasis" (caller soft-fails if missing).
 */
export function resolveExtractBackend(
  choice: ExtractBackendChoice,
  readiness: EngineReadiness,
): EffectiveExtractBackend {
  if (choice === "fetch") return "fetch";
  if (choice === "oasis") return "oasis";
  return readiness.oasisReady === true ? "oasis" : "fetch";
}

/**
 * True when the resolved dig backend can run now.
 * Forced Oasis with missing runtime → false (fetch is always runnable).
 */
export function isExtractBackendReady(
  backend: EffectiveExtractBackend,
  readiness: EngineReadiness,
): boolean {
  if (backend === "fetch") return true;
  return readiness.oasisReady === true;
}

/** SERP HTML: auto → Oasis if ready else null. */
export function resolveSerpBrowserEngine(
  _choice: SerpBrowserEngineChoice,
  readiness: EngineReadiness,
): EffectiveSerpBrowserEngine | null {
  // Oasis is the only headless SERP engine.
  return readiness.oasisReady === true ? "oasis" : null;
}

/** True when the resolved SERP/managed engine runtime is actually present. */
export function isHeadlessEngineReady(
  engine: HeadlessEngine | null,
  readiness: EngineReadiness,
): engine is HeadlessEngine {
  if (!engine) return false;
  if (engine === "oasis") return readiness.oasisReady === true;
  return false;
}

/** Managed browser: same readiness rule as SERP. personal/remote ignore. */
export function resolveManagedEngine(
  _choice: ManagedEngineChoice,
  readiness: EngineReadiness,
): EffectiveManagedEngine | null {
  // Oasis is the only managed browser engine. "auto" and "oasis" both mean:
  // return Oasis when its runtime is ready, otherwise null.
  return readiness.oasisReady === true ? "oasis" : null;
}

export async function resolveExtractBackendAsync(
  choice: ExtractBackendChoice,
  opts?: Parameters<typeof probeEngineReadiness>[0],
): Promise<EffectiveExtractBackend> {
  return resolveExtractBackend(choice, await probeEngineReadiness(opts));
}

export async function resolveSerpBrowserEngineAsync(
  choice: SerpBrowserEngineChoice,
  opts?: Parameters<typeof probeEngineReadiness>[0],
): Promise<EffectiveSerpBrowserEngine | null> {
  return resolveSerpBrowserEngine(choice, await probeEngineReadiness(opts));
}

export async function resolveManagedEngineAsync(
  choice: ManagedEngineChoice,
  opts?: Parameters<typeof probeEngineReadiness>[0],
): Promise<EffectiveManagedEngine | null> {
  return resolveManagedEngine(choice, await probeEngineReadiness(opts));
}
