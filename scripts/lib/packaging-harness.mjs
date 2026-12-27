/**
 * Resolve envoy-harness commit for installer packaging (EnvoyCoder packaging-versions pattern).
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

import { DEFAULT_HARNESS_REPO_URL, readHarnessCommit, repoRoot } from "./harness-pin.mjs";

const FULL_COMMIT = /^[0-9a-f]{40}$/;

export { DEFAULT_HARNESS_REPO_URL as DEFAULT_PACK_HARNESS_URL };

export function latestHarnessCommit(url = DEFAULT_HARNESS_REPO_URL, spawn = spawnSync) {
  const result = spawn("git", ["ls-remote", "--exit-code", url, "refs/heads/main"], {
    encoding: "utf8",
    timeout: 60_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    const detail = result.error?.message ?? (result.stderr ?? "").trim();
    throw new Error(
      `Could not resolve the latest envoy-harness commit from ${url}: ${detail || `git exited ${result.status}`}.\n` +
        "  Set ENVOYHOME_HARNESS_UPDATE=0 to use scripts/envoy-harness.pin, or ENVOY_HARNESS_COMMIT for an explicit SHA.",
    );
  }
  for (const line of (result.stdout ?? "").split(/\r?\n/)) {
    const [commit, ref] = line.trim().split(/\s+/);
    if (ref === "refs/heads/main" && FULL_COMMIT.test(commit ?? "")) return commit;
  }
  throw new Error(`${url} did not return a full commit for refs/heads/main.`);
}

function resolveHarnessDir(env = process.env) {
  const override = (env.ENVOY_HARNESS_DIR ?? "").trim();
  return override ? path.resolve(override) : path.join(repoRoot, "..", "envoy-harness");
}

/** Local ../envoy-harness HEAD when peers:fetch already checked it out. */
export function readSiblingHarnessHeadSync(harnessDir = resolveHarnessDir(), spawn = spawnSync) {
  const pkg = path.join(harnessDir, "packages", "envoy-harness", "package.json");
  if (!existsSync(pkg)) return undefined;
  const result = spawn("git", ["-C", harnessDir, "rev-parse", "HEAD"], {
    encoding: "utf8",
    timeout: 15_000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) return undefined;
  const head = (result.stdout ?? "").trim();
  return FULL_COMMIT.test(head) ? head : undefined;
}

/**
 * `latest` packaging resolve — git ls-remote first; offline fall back to sibling HEAD, then pin.
 *
 * @returns {{ commit: string; from: string; source: "pin" | "override" | "latest" }}
 */
export function resolveLatestHarnessCommitForPack(env = process.env, spawn = spawnSync) {
  const url = env.ENVOY_HARNESS_REPO_URL?.trim() || DEFAULT_HARNESS_REPO_URL;
  try {
    const commit = latestHarnessCommit(url, spawn);
    return { commit, from: "main (latest via git ls-remote)", source: "latest" };
  } catch {
    const sibling = readSiblingHarnessHeadSync(resolveHarnessDir(env), spawn);
    if (sibling) {
      return {
        commit: sibling,
        from: `../envoy-harness @ ${sibling.slice(0, 12)}… (offline; ls-remote failed)`,
        /** Not a remote "latest" — do not force re-fetch in stage-desktop-bundle. */
        source: "sibling",
      };
    }
    const pin = readHarnessCommit(env);
    return {
      commit: pin.commit,
      from: `${pin.from} (offline; ls-remote failed)`,
      source: "pin",
    };
  }
}

/**
 * @returns {{ commit: string; from: string; source: "pin" | "override" | "latest" }}
 */
export function resolvePackHarnessCommit(env = process.env) {
  const update = (env.ENVOYHOME_HARNESS_UPDATE ?? "").trim().toLowerCase();
  if (update === "latest" || update === "1") {
    return resolveLatestHarnessCommitForPack(env);
  }
  if (update === "0" || update === "false" || update === "off") {
    return readHarnessCommit(env);
  }
  if (update && FULL_COMMIT.test(update)) {
    return { commit: update, from: "ENVOYHOME_HARNESS_UPDATE", source: "override" };
  }
  if (update) {
    throw new Error(
      `ENVOYHOME_HARNESS_UPDATE must be latest|1|0|false or a full 40-char SHA, not ${JSON.stringify(update)}.`,
    );
  }
  return readHarnessCommit(env);
}