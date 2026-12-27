// Read-only skill packs shipped beside the daemon bundle (samples + harness sync).

import { readdir, readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeJoin } from "./fs-jail.js";
import { resolveHarnessSkillsDir } from "./harness-runtime-overlay.js";

export type BundledSkillBundle = "sample" | "harness";

export type BundledSkillCatalogRow = {
  bundle: BundledSkillBundle;
  id: string;
  name: string;
  description: string;
  /** Pass to `home.installSkill` with `source: "bundled"`. */
  installRef: string;
};

const BUNDLE_SUBDIR: Record<BundledSkillBundle, string> = {
  sample: "skills-samples",
  harness: "skills-harness",
};

const BUNDLE_REF_PREFIX: Record<BundledSkillBundle, string> = {
  sample: "sample",
  harness: "harness",
};

const SAFE_ID = /^[a-zA-Z0-9._-]+$/;

function parseFrontmatterName(text: string): { name: string; description: string } {
  let name = "skill";
  let description = "";
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/u.exec(text);
  if (match) {
    const fm = match[1] ?? "";
    const body = match[2] ?? "";
    const nameLine = fm.match(/^name:\s*(.+)$/m);
    if (nameLine?.[1]) name = nameLine[1].trim().replace(/^["']|["']$/g, "");
    const descLine = fm.match(/^description:\s*(.+)$/m);
    if (descLine?.[1]) description = descLine[1].trim().replace(/^["']|["']$/g, "");
    if (!description) {
      const first = body
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l.length > 0 && !l.startsWith("#"));
      if (first) description = first.slice(0, 160);
    }
  }
  return { name, description };
}

/** Resolve directory that contains `skills-samples/` (and optionally `skills-harness/`). */
export function resolveDaemonBundleRoot(): string | null {
  const candidates: string[] = [];
  const fromEnv = process.env.ENVOYHOME_DAEMON_BUNDLE_DIR?.trim();
  if (fromEnv) candidates.push(fromEnv);
  const fromJs = process.env.ENVOYHOME_DAEMON_JS?.trim();
  if (fromJs) candidates.push(dirname(fromJs));

  for (const root of candidates) {
    if (existsSync(join(root, BUNDLE_SUBDIR.sample))) return root;
  }

  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const devPkgRoot = join(moduleDir, "..");
  if (existsSync(join(devPkgRoot, BUNDLE_SUBDIR.sample))) return devPkgRoot;

  return null;
}

export function parseBundledInstallRef(ref: string): { bundle: BundledSkillBundle; id: string } {
  const trimmed = ref.trim();
  const sep = trimmed.indexOf(":");
  if (sep <= 0) {
    throw new Error('bundled ref must be "sample:<id>" or "harness:<id>"');
  }
  const prefix = trimmed.slice(0, sep);
  const id = trimmed.slice(sep + 1);
  if (prefix !== "sample" && prefix !== "harness") {
    throw new Error('bundled ref prefix must be "sample" or "harness"');
  }
  if (!id || !SAFE_ID.test(id)) {
    throw new Error("bundled skill id contains invalid characters");
  }
  return { bundle: prefix, id };
}

export function resolveBundledSkillDir(
  bundle: BundledSkillBundle,
  id: string,
): string | null {
  if (!SAFE_ID.test(id)) return null;
  const root = resolveDaemonBundleRoot();
  if (!root) return null;
  try {
    return safeJoin(safeJoin(root, BUNDLE_SUBDIR[bundle]), id);
  } catch {
    return null;
  }
}

export async function listBundledSkillCatalog(): Promise<BundledSkillCatalogRow[]> {
  const root = resolveDaemonBundleRoot();
  if (!root) return [];

  const out: BundledSkillCatalogRow[] = [];
  for (const bundle of ["sample", "harness"] as const) {
    const dir =
      bundle === "harness"
        ? (resolveHarnessSkillsDir(root) ?? join(root, BUNDLE_SUBDIR.harness))
        : join(root, BUNDLE_SUBDIR[bundle]);
    let entries: string[] = [];
    try {
      const st = await stat(dir);
      if (!st.isDirectory()) continue;
      entries = (await readdir(dir, { withFileTypes: true }))
        .filter(
          (e) =>
            e.isDirectory() &&
            e.name !== "node_modules" &&
            !e.name.startsWith(".") &&
            SAFE_ID.test(e.name),
        )
        .map((e) => e.name);
    } catch {
      continue;
    }
    for (const id of entries.sort()) {
      if (!SAFE_ID.test(id)) continue;
      const skillMd = join(dir, id, "SKILL.md");
      let name = id;
      let description = "";
      try {
        const parsed = parseFrontmatterName(await readFile(skillMd, "utf8"));
        name = parsed.name || basename(id);
        description = parsed.description;
      } catch {
        continue;
      }
      out.push({
        bundle,
        id,
        name,
        description,
        installRef: `${BUNDLE_REF_PREFIX[bundle]}:${id}`,
      });
    }
  }
  return out;
}