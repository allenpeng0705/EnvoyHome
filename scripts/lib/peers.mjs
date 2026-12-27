/**
 * Shared peer-sibling layout for fetch-peers / peers-check.
 *
 * Linked deps (pnpm-workspace.yaml overrides) must exist as siblings of EnvoyHome.
 * EnvoyCoder is reference-only — never a merge-gate failure when missing.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "../..");
export const PARENT_DIR = path.dirname(REPO_ROOT);

/** Default clone base when ENVOYHOME_PEERS_GIT_BASE is unset (public GitHub). */
export const DEFAULT_PEERS_GIT_BASE = "https://github.com/allenpeng0705";

/** Required for pnpm link: + packagers. */
export const REQUIRED_PEERS = [
  {
    name: "EnvoyMesh",
    markers: [
      "packages/protocol",
      "packages/host-connect",
      "packages/reuse-host",
      "packages/network",
      "packages/identity",
    ],
  },
  {
    name: "envoy-harness",
    markers: ["packages/envoy-harness"],
  },
];

/** Optional reference sibling (patterns only — not linked). */
export const OPTIONAL_PEERS = [{ name: "EnvoyCoder", markers: [] }];

export function peerBranch(env = process.env) {
  return (env.ENVOYHOME_PEER_BRANCH ?? "main").trim() || "main";
}

export function peersGitBase(env = process.env) {
  const configured = (env.ENVOYHOME_PEERS_GIT_BASE ?? "").trim();
  return configured || DEFAULT_PEERS_GIT_BASE;
}

export function peersCloneDepth(env = process.env) {
  const raw = (env.ENVOYHOME_PEERS_DEPTH ?? "1").trim();
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

export function siblingPath(name) {
  return path.join(PARENT_DIR, name);
}

/** True when `root` exists and required package folders are present. */
export function peerLayoutReady(root, peer) {
  if (!existsSync(root)) return false;
  for (const marker of peer.markers) {
    if (!existsSync(path.join(root, marker))) return false;
  }
  return true;
}

/** True when the sibling directory exists and required package folders are present. */
export function localPeerReady(peer) {
  return peerLayoutReady(siblingPath(peer.name), peer);
}

export function isGitCheckout(dir) {
  return existsSync(path.join(dir, ".git"));
}

const GIT_READ_OPTS = { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] };

export function gitBranch(dir) {
  try {
    return execFileSync(
      "git",
      ["-C", dir, "rev-parse", "--abbrev-ref", "HEAD"],
      GIT_READ_OPTS,
    ).trim();
  } catch {
    return "?";
  }
}

/** False when .git exists but there is no commit yet (empty init) or the tree is broken. */
export function gitHasHead(dir) {
  try {
    execFileSync("git", ["-C", dir, "rev-parse", "--verify", "HEAD"], GIT_READ_OPTS);
    return true;
  } catch {
    return false;
  }
}

export function clonePeer(name, { base, branch, depth }) {
  const dest = siblingPath(name);
  const url = `${base.replace(/\/$/, "")}/${name}.git`;
  execFileSync(
    "git",
    ["clone", "--depth", String(depth), "--branch", branch, url, dest],
    { stdio: "inherit" },
  );
}
