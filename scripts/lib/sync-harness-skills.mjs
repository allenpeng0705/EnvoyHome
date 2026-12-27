/**
 * Copy read-only harness skill packs beside the packaged daemon (`skills-harness/`).
 * Household samples stay in `skills-samples/` (EnvoyHome git).
 */

import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export function harnessSkillsSourceDir(harnessRoot) {
  return join(harnessRoot, "packages", "envoy-harness", "skills");
}

/**
 * @param {{ harnessRoot: string; destDir: string; commit?: string | null }} opts
 * @returns {{ ok: true; copied: number; skillIds: string[] } | { ok: false; reason: "missing_src" }}
 */
export function syncHarnessSkillsToDest({ harnessRoot, destDir, commit = null }) {
  const src = harnessSkillsSourceDir(harnessRoot);
  if (!existsSync(src)) {
    return { ok: false, reason: "missing_src" };
  }
  rmSync(destDir, { recursive: true, force: true });
  mkdirSync(destDir, { recursive: true });
  const skillIds = [];
  for (const ent of readdirSync(src, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const skillMd = join(src, ent.name, "SKILL.md");
    if (!existsSync(skillMd)) continue;
    cpSync(join(src, ent.name), join(destDir, ent.name), { recursive: true });
    skillIds.push(ent.name);
  }
  writeFileSync(
    join(destDir, "manifest.json"),
    JSON.stringify(
      {
        harnessCommit: commit ?? null,
        syncedAt: new Date().toISOString(),
        skills: skillIds.map((id) => ({ id })),
      },
      null,
      2,
    ),
    "utf8",
  );
  return { ok: true, copied: skillIds.length, skillIds };
}