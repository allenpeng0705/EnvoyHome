#!/usr/bin/env node
/**
 * diagnose-peers — print where fetch-peers / peers:check look for siblings (no clone).
 *
 * Usage: node ./scripts/diagnose-peers.mjs
 * Windows: node .\scripts\diagnose-peers.mjs
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  REPO_ROOT,
  PARENT_DIR,
  REQUIRED_PEERS,
  OPTIONAL_PEERS,
  siblingPath,
  localPeerReady,
  isGitCheckout,
  gitBranch,
  gitHasHead,
  peerBranch,
} from "./lib/peers.mjs";

const expectedBranch = peerBranch();

function tryGitVersion() {
  try {
    return execFileSync("git", ["--version"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (e) {
    return `not found (${e instanceof Error ? e.message : e})`;
  }
}

function listNearbyDirs() {
  if (!existsSync(PARENT_DIR)) {
    console.log(`  (parent folder does not exist: ${PARENT_DIR})`);
    return;
  }
  let names;
  try {
    names = readdirSync(PARENT_DIR);
  } catch (e) {
    console.log(`  (cannot read parent: ${e instanceof Error ? e.message : e})`);
    return;
  }
  const dirs = names
    .filter((n) => {
      try {
        return statSync(path.join(PARENT_DIR, n)).isDirectory();
      } catch {
        return false;
      }
    })
    .sort();
  console.log(`  Directories under parent (${dirs.length}):`);
  for (const d of dirs) {
    const hint =
      /envoy|mesh|harness|coder/i.test(d) && !["EnvoyMesh", "envoy-harness", "EnvoyHome"].includes(d)
        ? "  ← name close but not exact?"
        : "";
    console.log(`    - ${d}${hint}`);
  }
}

const problems = [];

console.log("diagnose-peers — sibling layout for this EnvoyHome checkout");
console.log("");
console.log(`  EnvoyHome root (from script location): ${REPO_ROOT}`);
console.log(`  Peer parent (../ from root):            ${PARENT_DIR}`);
console.log(`  Expected branch (ENVOYHOME_PEER_BRANCH): ${expectedBranch}`);
console.log(`  git: ${tryGitVersion()}`);
console.log(`  ENVOYHOME_PEERS_NO_GIT=${JSON.stringify(process.env.ENVOYHOME_PEERS_NO_GIT ?? "")}`);
console.log(`  ENVOYHOME_PEERS_GIT_BASE=${JSON.stringify(process.env.ENVOYHOME_PEERS_GIT_BASE ?? "")}`);
console.log("");

function reportPeer(peer, { required }) {
  const dir = siblingPath(peer.name);
  console.log(`[${required ? "required" : "optional"}] ${peer.name}`);
  console.log(`  Path: ${dir}`);
  if (!existsSync(dir)) {
    problems.push(`missing folder: ${dir}`);
    console.log("  Status: MISSING (no directory at that path)");
    return;
  }
  console.log("  Status: directory exists");
  for (const marker of peer.markers) {
    const pkg = path.join(dir, marker);
    const ok = existsSync(pkg);
    console.log(`    ${ok ? "OK" : "MISSING"}  ${marker}`);
    if (!ok && required) problems.push(`missing ${path.join(peer.name, marker)}`);
  }
  if (peer.markers.length === 0) {
    console.log("    (no package markers — reference-only)");
  }
  const ready = localPeerReady(peer);
  console.log(`  localPeerReady: ${ready}`);
  if (!isGitCheckout(dir)) {
    problems.push(`${peer.name}: not a .git checkout`);
    console.log("  Git: not a checkout (.git missing)");
    return;
  }
  if (!gitHasHead(dir)) {
    problems.push(`${peer.name}: .git present but no commits (broken or empty checkout)`);
    console.log("  Git: .git exists but HEAD is missing — delete folder and re-clone");
    return;
  }
  const branch = gitBranch(dir);
  console.log(`  Git branch: ${branch}`);
  if (branch !== expectedBranch) {
    problems.push(`${peer.name}: on '${branch}', expected '${expectedBranch}'`);
  }
}

for (const peer of REQUIRED_PEERS) reportPeer(peer, { required: true });
console.log("");
for (const peer of OPTIONAL_PEERS) reportPeer(peer, { required: false });

console.log("");
console.log("Nearby folders (peers must use exact names EnvoyMesh + envoy-harness):");
listNearbyDirs();

console.log("");
if (problems.length === 0) {
  console.log("diagnose-peers OK — fetch-peers should use local siblings.");
  process.exit(0);
}
console.log(`diagnose-peers FAIL — ${problems.length} issue(s):`);
for (const p of problems) console.log(`  - ${p}`);
console.log("");
console.log("Fixes:");
console.log("  • Peers must sit in the peer parent folder listed above (not inside EnvoyHome).");
console.log("  • Rename to EnvoyMesh and envoy-harness exactly, or use directory junctions:");
console.log('      cmd /c mklink /J "D:\\parent\\EnvoyMesh" "D:\\wherever\\EnvoyMesh"');
console.log(`  • Wrong branch: git checkout ${expectedBranch} in each sibling, or set ENVOYHOME_PEER_BRANCH.`);
console.log("  • Then: node .\\scripts\\fetch-peers.mjs && node .\\scripts\\peers-check.mjs");
process.exit(1);