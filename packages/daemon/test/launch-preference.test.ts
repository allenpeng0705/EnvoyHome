import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { homePaths } from "../dist/home-paths.js";
import {
  launchPreferenceFromPlacementFilter,
  readLaunchPreference,
  shouldRestoreLocalOnLaunch,
  writeLaunchPreference,
} from "../dist/local-engine/launch-preference.js";

test("launch preference: write cloud blocks restore even when infer local", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-launch-"));
  const paths = homePaths(stateDir);
  await writeLaunchPreference(paths, "cloud");
  assert.equal(await shouldRestoreLocalOnLaunch(paths, () => "local"), false);
  assert.equal(await readLaunchPreference(paths), "cloud");
});

test("launch preference: local allows restore", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-launch-"));
  const paths = homePaths(stateDir);
  await writeLaunchPreference(paths, "local");
  assert.equal(await shouldRestoreLocalOnLaunch(paths), true);
  const raw = JSON.parse(await readFile(paths.localEngineLaunchPreferenceJson, "utf8")) as {
    preference?: string;
  };
  assert.equal(raw.preference, "local");
});

test("placement filter maps to launch preference writes", () => {
  assert.equal(launchPreferenceFromPlacementFilter("local"), "local");
  assert.equal(launchPreferenceFromPlacementFilter("cloud"), "cloud");
  assert.equal(launchPreferenceFromPlacementFilter("any"), undefined);
});