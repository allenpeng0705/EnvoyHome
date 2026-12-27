/**
 * Build only the envoy-harness monorepo subgraph needed to embed
 * `@envoymesh/envoy-harness` in the desktop daemon — not adapter/tui/web.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export const HARNESS_EMBED_PACKAGE = "@envoymesh/envoy-harness";

export function harnessEmbedBuildScript(harnessRoot) {
  return join(harnessRoot, "scripts", "build-workspace.mjs");
}

/** True when a plain `pnpm install` at the harness root has linked core workspace deps. */
export function harnessWorkspaceInstallReady(harnessRoot) {
  const harnessPkg = join(harnessRoot, "packages", "envoy-harness");
  const oasisPkg = join(harnessPkg, "node_modules", "@oasiswww", "browser", "package.json");
  const linkedProcess = join(
    harnessPkg,
    "node_modules",
    "@envoymesh",
    "envoy-process",
    "package.json",
  );
  return existsSync(oasisPkg) && existsSync(linkedProcess);
}

/**
 * @param {string} harnessRoot absolute path to envoy-harness repo root
 */
export function runHarnessEmbedBuild(harnessRoot) {
  const script = harnessEmbedBuildScript(harnessRoot);
  if (!existsSync(script)) {
    throw new Error(
      `missing ${script} — use a full envoy-harness monorepo checkout beside EnvoyHome`,
    );
  }
  const env = { ...process.env };
  delete env.CI;
  const result = spawnSync(
    process.execPath,
    [script, "--until", HARNESS_EMBED_PACKAGE],
    { cwd: harnessRoot, stdio: "inherit", env },
  );
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}