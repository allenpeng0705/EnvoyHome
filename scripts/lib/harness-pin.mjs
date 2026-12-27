/**
 * The Envoy Harness commit a shipped desktop bundle embeds — and the clone that
 * puts exactly that commit on disk (EnvoyCoder `scripts/lib/harness-pin.mjs`).
 *
 * EnvoyHome esbuild-inlines `@envoymesh/envoy-harness` into the daemon package.
 * Without a pin, two builds of the same product version can ship two different
 * harness revisions (`@envoymesh/envoy-harness` is not on npm — only a commit
 * identifies what got embedded). `scripts/envoy-harness.pin` is that handle
 * (currently tracks harness **0.3.0**). `ENVOY_HARNESS_COMMIT` overrides it.
 *
 * Packagers need not clone harness first: `stage-desktop-bundle.mjs` checks out
 * the pin into `../envoy-harness` (or `ENVOY_HARNESS_DIR`) when missing.
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** EnvoyHome repo root (`scripts/lib/` → up two). */
export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Tracked pin — one line, full 40-char commit. */
export const HARNESS_PIN_FILE = path.join(repoRoot, "scripts", "envoy-harness.pin");

/** Default public clone URL (override with ENVOY_HARNESS_REPO_URL). */
export const DEFAULT_HARNESS_REPO_URL = "https://github.com/allenpeng0705/envoy-harness.git";

const FULL_COMMIT = /^[0-9a-f]{40}$/;

function firstLine(text) {
  return (
    (text ?? "")
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? "(no output)"
  );
}

const GIT_PIPE = { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true };

function git(dest, args) {
  const result = spawnSync("git", ["-C", dest, ...args], { encoding: "utf8" });
  if (result.error) throw new Error(`git ${args.join(" ")} failed to start: ${result.error.message}`);
  return result;
}

function gitPipe(dest, args) {
  return spawnSync("git", ["-C", dest, ...args], GIT_PIPE);
}

function must(dest, args) {
  const result = git(dest, args);
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed in ${dest}: ${firstLine(result.stderr)}`);
  }
  return result;
}

/**
 * @returns {{ commit: string; from: string; source: "pin" | "override" }}
 */
export function readHarnessCommit(env = process.env) {
  const override = (env.ENVOY_HARNESS_COMMIT ?? "").trim();
  if (override.length > 0) {
    if (!FULL_COMMIT.test(override)) {
      throw new Error(
        `ENVOY_HARNESS_COMMIT is not a full 40-character commit: ${JSON.stringify(override)}.\n` +
          "  @envoymesh/envoy-harness is not on npm — only a full commit identifies a revision.",
      );
    }
    return { commit: override, from: "ENVOY_HARNESS_COMMIT", source: "override" };
  }
  let pinned;
  try {
    pinned = readFileSync(HARNESS_PIN_FILE, "utf8").trim();
  } catch {
    throw new Error(
      `the Envoy Harness pin is missing: ${path.relative(repoRoot, HARNESS_PIN_FILE)}\n` +
        "  Recreate it with the commit to ship, or set ENVOY_HARNESS_COMMIT.",
    );
  }
  if (!FULL_COMMIT.test(pinned)) {
    throw new Error(
      `${path.relative(repoRoot, HARNESS_PIN_FILE)} does not name a full 40-character commit: ` +
        `${JSON.stringify(pinned)}.`,
    );
  }
  return { commit: pinned, from: path.relative(repoRoot, HARNESS_PIN_FILE), source: "pin" };
}

/** Prefer the harness checkout HEAD (what was copied); fall back to pin / ENVOY_HARNESS_COMMIT. */
export function resolveHarnessTreeCommit(harnessRoot, env = process.env) {
  try {
    const head = spawnSync("git", ["-C", harnessRoot, "rev-parse", "HEAD"], {
      encoding: "utf8",
      timeout: 15_000,
      windowsHide: true,
    });
    const parsed = (head.stdout ?? "").trim();
    if (head.status === 0 && FULL_COMMIT.test(parsed)) return parsed;
  } catch {
    // not a git checkout — use pin env
  }
  return readHarnessCommit(env).commit;
}

/** @returns {string | undefined} full SHA at HEAD when `dest` is a git checkout */
export function readHarnessHead(dest) {
  try {
    const result = spawnSync("git", ["-C", dest, "rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const head = (result.stdout ?? "").trim();
    if (result.status === 0 && FULL_COMMIT.test(head)) return head;
  } catch {
    /* ignore */
  }
  return undefined;
}

function harnessMonorepoMarker(dest) {
  return path.join(dest, "packages", "envoy-harness", "package.json");
}

function commitPresentLocally(dest, commit) {
  return gitPipe(dest, ["cat-file", "-e", `${commit}^{commit}`]).status === 0;
}

function ensureOriginRemote(dest, url) {
  const remotes = (gitPipe(dest, ["remote"]).stdout ?? "").trim().split(/\s+/).filter(Boolean);
  if (!remotes.includes("origin")) {
    must(dest, ["remote", "add", "origin", url]);
    return;
  }
  const current = (gitPipe(dest, ["remote", "get-url", "origin"]).stdout ?? "").trim();
  if (current !== url) {
    must(dest, ["remote", "set-url", "origin", url]);
  }
}

/** Restore upstream so VS Code / GitHub Desktop do not show "Publish branch" after packaging. */
function trySetUpstreamBranch(dest, branch) {
  const remoteRef = `refs/remotes/origin/${branch}`;
  if (gitPipe(dest, ["rev-parse", "--verify", remoteRef]).status !== 0) {
    gitPipe(dest, [
      "fetch",
      "origin",
      `refs/heads/${branch}:refs/remotes/origin/${branch}`,
      "--depth",
      "1",
    ]);
  }
  if (gitPipe(dest, ["rev-parse", "--verify", remoteRef]).status === 0) {
    gitPipe(dest, ["branch", "--set-upstream-to", `origin/${branch}`, branch]);
  }
}

/**
 * Move an existing clone to `commit` without `rmSync` + `git init` (preserves a normal sibling).
 *
 * @returns {{ commit: string; branch: string } | null} null → caller may destroy-recreate
 */
export function trySyncHarnessInPlace(dest, url, commit, branch) {
  if (!existsSync(path.join(dest, ".git"))) return null;
  if (!existsSync(harnessMonorepoMarker(dest))) return null;
  if (!readHarnessHead(dest)) return null;

  ensureOriginRemote(dest, url);

  if (!commitPresentLocally(dest, commit)) {
    const shallow = git(dest, ["fetch", "--depth", "1", "origin", commit]);
    if (shallow.status !== 0) {
      const full = git(dest, ["fetch", "origin"]);
      if (full.status !== 0) return null;
    }
    if (!commitPresentLocally(dest, commit)) return null;
  }

  must(dest, ["checkout", "-B", branch, "--force", commit]);
  trySetUpstreamBranch(dest, branch);

  const head = readHarnessHead(dest);
  if (head !== commit) return null;
  const onBranch = (gitPipe(dest, ["rev-parse", "--abbrev-ref", "HEAD"]).stdout ?? "").trim();
  if (onBranch !== branch) return null;
  return { commit: head, branch };
}

/**
 * Use local ../envoy-harness when it is already at `commit` (no network).
 * Prefer {@link trySyncHarnessInPlace} before {@link checkoutHarnessCommit} (destructive).
 */
export function ensureHarnessAtCommit({ dest, url, commit, branch }) {
  const br = (branch ?? (process.env.ENVOYHOME_PEER_BRANCH ?? "main").trim()) || "main";
  const pkgMarker = harnessMonorepoMarker(dest);
  const head = readHarnessHead(dest);
  if (head === commit && existsSync(pkgMarker)) {
    return { commit: head, branch: br, skipped: true };
  }
  const forceDestroy = process.env.ENVOYHOME_HARNESS_DESTROY_SIBLING === "1";
  if (!forceDestroy) {
    const synced = trySyncHarnessInPlace(dest, url, commit, br);
    if (synced) return { ...synced, skipped: false, inPlace: true };
  }
  return { ...checkoutHarnessCommit({ dest, url, commit, branch: br }), skipped: false, inPlace: false };
}

/**
 * Clone `url` at exactly `commit` into `dest` (wiped first). Never falls back to a branch tip.
 *
 * Checks out a named local branch (default `ENVOYHOME_PEER_BRANCH` / `main`) at that
 * commit — not a detached HEAD — so `scripts/peers-check.sh` accepts the tree.
 */
export function checkoutHarnessCommit({
  dest,
  url,
  commit,
  branch = (process.env.ENVOYHOME_PEER_BRANCH ?? "main").trim() || "main",
}) {
  if (!FULL_COMMIT.test(commit)) {
    throw new Error(`refusing to check out a non-commit: ${JSON.stringify(commit)}`);
  }
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  must(dest, ["init", "--quiet"]);
  must(dest, ["remote", "add", "origin", url]);

  const shallow = git(dest, ["fetch", "--depth", "1", "origin", commit]);
  if (shallow.status !== 0) {
    const full = git(dest, ["fetch", "origin"]);
    if (full.status !== 0) {
      throw new Error(
        `could not fetch Envoy Harness from ${url} to reach ${commit}.\n` +
          `  shallow fetch: ${firstLine(shallow.stderr)}\n` +
          `  full fetch:    ${firstLine(full.stderr)}`,
      );
    }
  }

  // -B creates/resets the local branch at `commit` (peers-check expects this name).
  const checkout = git(dest, ["checkout", "-B", branch, "--force", commit]);
  if (checkout.status !== 0) {
    throw new Error(
      `Envoy Harness ${commit} is not a commit in ${url}.\n` +
        `  git: ${firstLine(checkout.stderr)}\n` +
        "  Fix scripts/envoy-harness.pin or set ENVOY_HARNESS_COMMIT — this build will not fall back to a branch tip.",
    );
  }

  const head = (must(dest, ["rev-parse", "HEAD"]).stdout ?? "").trim();
  if (head !== commit) {
    throw new Error(
      `Envoy Harness checkout landed on ${head || "(nothing)"}, not the pinned ${commit}.`,
    );
  }
  const onBranch = (must(dest, ["rev-parse", "--abbrev-ref", "HEAD"]).stdout ?? "").trim();
  if (onBranch !== branch) {
    throw new Error(
      `Envoy Harness checkout is on '${onBranch || "(detached)"}', expected branch '${branch}' for peers:check.`,
    );
  }
  trySetUpstreamBranch(dest, branch);
  return { commit: head, branch };
}
