/**
 * OTA-H2 — when a browser-runtime pack is active, materialize harness + Oasis +
 * skills beside the packaged daemon so Node resolves `@envoymesh/envoy-harness`
 * from disk (external to main.mjs) after reboot.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const HARNESS_PKG = "@envoymesh/envoy-harness";

function shouldCopyPackDep(name: string): boolean {
  return name === "playwright-core" || name.startsWith("@oasiswww");
}

/** Sync active runtime pack onto packaged `dist-daemon` tree (no-op in dev checkout). */
export function applyHarnessRuntimeOverlay(bundleDir: string, packRoot: string): void {
  if (!existsSync(join(packRoot, "package.json"))) return;
  if (!existsSync(bundleDir)) return;

  const nm = join(bundleDir, "node_modules");
  const harnessDest = join(nm, ...HARNESS_PKG.split("/"));
  mkdirSync(harnessDest, { recursive: true });
  for (const name of ["dist", "package.json"]) {
    const src = join(packRoot, name);
    if (!existsSync(src)) continue;
    const dest = join(harnessDest, name);
    rmSync(dest, { recursive: true, force: true });
    cpSync(src, dest, { recursive: true, force: true });
  }

  const packNm = join(packRoot, "node_modules");
  if (existsSync(packNm)) {
    mkdirSync(nm, { recursive: true });
    for (const entry of readdirSync(packNm)) {
      if (!shouldCopyPackDep(entry)) continue;
      const src = join(packNm, entry);
      const dest = join(nm, entry);
      rmSync(dest, { recursive: true, force: true });
      cpSync(src, dest, { recursive: true, force: true, dereference: true });
    }
  }

  const skillsSrc = join(packRoot, "skills");
  if (existsSync(skillsSrc)) {
    const skillsDest = join(bundleDir, "skills-harness");
    rmSync(skillsDest, { recursive: true, force: true });
    cpSync(skillsSrc, skillsDest, { recursive: true, force: true });
  }
}

export function resolveHarnessSkillsDir(bundleRoot: string | null): string | null {
  const runtime = (process.env.ENVOYHOME_BROWSER_RUNTIME_DIR ?? "").trim();
  if (runtime && existsSync(join(runtime, "skills"))) return join(runtime, "skills");
  if (bundleRoot && existsSync(join(bundleRoot, "skills-harness"))) {
    return join(bundleRoot, "skills-harness");
  }
  return null;
}