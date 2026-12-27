#!/usr/bin/env node
/**
 * Daemon `tsc` resolves `@oasiswww/browser` via tsconfig paths under envoy-harness
 * and links `@envoymesh/envoy-harness` types from harness `dist/`. Fresh harness
 * checkouts often skip `pnpm install` when ENVOYHOME_HARNESS_UPDATE=0.
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  harnessWorkspaceInstallReady,
  runHarnessEmbedBuild,
} from "./lib/build-harness-embed.mjs";
import { repoRoot } from "./lib/harness-pin.mjs";

function harnessRoot() {
  const override = (process.env.ENVOY_HARNESS_DIR ?? "").trim();
  return override ? override : join(repoRoot, "..", "envoy-harness");
}

function runPnpm(cwd, args) {
  const env = { ...process.env };
  delete env.CI;
  const result = spawnSync("pnpm", args, {
    cwd,
    stdio: "inherit",
    env,
    shell: process.platform === "win32",
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

const root = harnessRoot();
const harnessPkg = join(root, "packages", "envoy-harness");
const oasisPkg = join(harnessPkg, "node_modules", "@oasiswww", "browser", "package.json");
const harnessTypes = join(harnessPkg, "dist", "index.d.ts");

if (!existsSync(join(harnessPkg, "package.json"))) {
  console.error(
    `ensure-harness-deps: missing envoy-harness checkout at ${root}\n` +
      "  Run: pnpm peers:fetch && pnpm peers:check",
  );
  process.exit(1);
}

if (!harnessWorkspaceInstallReady(root)) {
  console.log("ensure-harness-deps: installing envoy-harness workspace (pnpm links)…");
  runPnpm(root, ["install"]);
}

if (!existsSync(oasisPkg)) {
  console.error(
    "ensure-harness-deps: @oasiswww/browser is still missing under envoy-harness after pnpm install.\n" +
      `  Expected: ${oasisPkg}\n` +
      "  From ../envoy-harness run: pnpm install",
  );
  process.exit(1);
}

if (!existsSync(harnessTypes)) {
  console.log(
    "ensure-harness-deps: building @envoymesh/envoy-harness for embed (not full monorepo)…",
  );
  runHarnessEmbedBuild(root);
}

if (!existsSync(harnessTypes)) {
  console.error(
    "ensure-harness-deps: envoy-harness dist/ is missing — daemon cannot typecheck.\n" +
      `  Expected: ${harnessTypes}\n` +
      "  From ../envoy-harness run: pnpm install && node scripts/build-workspace.mjs --until @envoymesh/envoy-harness",
  );
  process.exit(1);
}

console.log("ensure-harness-deps: envoy-harness Oasis + types OK.");