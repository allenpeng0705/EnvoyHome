// Household launch intent: restore local sidecar/process on daemon boot (Design §8.5 / `2026-12-15y`).

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { HomePaths } from "../home-paths.js";

export type LaunchInferencePreference = "local" | "cloud";

type Stored = {
  preference: LaunchInferencePreference;
  updatedAt: string;
};

export async function readLaunchPreference(
  paths: HomePaths,
  infer?: () => LaunchInferencePreference,
): Promise<LaunchInferencePreference> {
  try {
    const raw = JSON.parse(await readFile(paths.localEngineLaunchPreferenceJson, "utf8")) as Stored;
    if (raw.preference === "local" || raw.preference === "cloud") return raw.preference;
  } catch {
    /* missing or corrupt */
  }
  return infer?.() ?? "cloud";
}

export async function writeLaunchPreference(
  paths: HomePaths,
  preference: LaunchInferencePreference,
): Promise<void> {
  const payload: Stored = {
    preference,
    updatedAt: new Date().toISOString(),
  };
  await mkdir(dirname(paths.localEngineLaunchPreferenceJson), { recursive: true });
  await writeFile(paths.localEngineLaunchPreferenceJson, JSON.stringify(payload, null, 0), {
    mode: 0o600,
  });
}

export async function shouldRestoreLocalOnLaunch(
  paths: HomePaths,
  infer?: () => LaunchInferencePreference,
): Promise<boolean> {
  return (await readLaunchPreference(paths, infer)) === "local";
}

/** Routing card: Cloud / Local only / Smart (`any`). */
export function launchPreferenceFromPlacementFilter(
  filter: "any" | "local" | "cloud",
): LaunchInferencePreference | undefined {
  if (filter === "local") return "local";
  if (filter === "cloud") return "cloud";
  return undefined;
}