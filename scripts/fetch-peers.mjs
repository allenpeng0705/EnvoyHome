#!/usr/bin/env node
/**
 * fetch-peers — make sibling repos available next to EnvoyHome.
 *
 * Order (fail-closed):
 *   1. Prefer an existing local sibling (directory + expected packages).
 *   2. Else shallow-clone from ENVOYHOME_PEERS_GIT_BASE, or the public default
 *      https://github.com/allenpeng0705 when that env is unset.
 *
 * Required: EnvoyMesh, envoy-harness.
 * Optional: EnvoyCoder (clone when missing if git works; never fail the script
 *           solely because EnvoyCoder is absent — same as peers:check).
 *
 * Env:
 *   ENVOYHOME_PEERS_GIT_BASE  clone base (default: https://github.com/allenpeng0705)
 *   ENVOYHOME_PEER_BRANCH     branch (default: main)
 *   ENVOYHOME_PEERS_DEPTH     clone depth (default: 1)
 *   ENVOYHOME_PEERS_NO_GIT=1  never clone — local-only (fail if a required peer is missing)
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import {
  REPO_ROOT,
  PARENT_DIR,
  REQUIRED_PEERS,
  OPTIONAL_PEERS,
  localPeerReady,
  peerLayoutReady,
  peerBranch,
  peersGitBase,
  peersCloneDepth,
  clonePeer,
  siblingPath,
  isGitCheckout,
  gitHasHead,
} from "./lib/peers.mjs";

const branch = peerBranch();
const depth = peersCloneDepth();
const base = peersGitBase();
const noGit = process.env.ENVOYHOME_PEERS_NO_GIT === "1";
const configuredBase = (process.env.ENVOYHOME_PEERS_GIT_BASE ?? "").trim();

console.log(`fetch-peers: EnvoyHome root ${REPO_ROOT}`);
console.log(`fetch-peers: sibling parent ${PARENT_DIR}`);
if (noGit) console.log("fetch-peers: ENVOYHOME_PEERS_NO_GIT=1 (will not clone)");

/** Stdout only — PowerShell treats node stderr as a single ErrorRecord and hides the rest. */
function failLayout(peer, expectedRoot) {
  const missing = peer.markers.filter(
    (marker) => !existsSync(path.join(expectedRoot, marker)),
  );
  console.log("");
  console.log(
    `fetch-peers FAIL: ../${peer.name} is present but required paths are missing.`,
  );
  console.log(`  Root: ${expectedRoot}`);
  for (const marker of peer.markers) {
    const ok = !missing.includes(marker);
    console.log(`  ${ok ? "OK" : "MISSING"}: ${path.join(expectedRoot, marker)}`);
  }
  const rootPkg = path.join(expectedRoot, "package.json");
  if (existsSync(rootPkg)) {
    try {
      const name = JSON.parse(readFileSync(rootPkg, "utf8")).name;
      if (name === "@envoymesh/envoy-harness") {
        console.log("");
        console.log(
          "  Hint: this folder is the harness PACKAGE only. Clone the full monorepo",
        );
        console.log(
          "  (repo root must contain packages/envoy-harness/, not package.json @envoymesh/envoy-harness at top).",
        );
      } else if (name === "envoy-harness-monorepo") {
        console.log("");
        console.log(
          "  Hint: monorepo package.json found but packages/envoy-harness/ is missing — run:",
        );
        console.log(`    git -C "${expectedRoot}" pull`);
        console.log(`    git -C "${expectedRoot}" submodule update --init --recursive`);
      }
    } catch {
      /* ignore */
    }
  }
  const packagesDir = path.join(expectedRoot, "packages");
  if (existsSync(packagesDir)) {
    try {
      const kids = readdirSync(packagesDir).slice(0, 12);
      console.log(`  packages/ contains: ${kids.join(", ") || "(empty)"}`);
    } catch {
      /* ignore */
    }
  } else if (isGitCheckout(expectedRoot) && !gitHasHead(expectedRoot)) {
    console.log("");
    console.log(
      "  Hint: .git exists but there are no commits (failed clone or empty init). Remove the folder and re-clone.",
    );
  }
  console.log("");
  console.log("  Fix (PowerShell, adjust drive if needed):");
  console.log("    cd (Split-Path (Get-Location))   # parent of EnvoyHome");
  console.log(`    Rename-Item ${peer.name} ${peer.name}.old -ErrorAction SilentlyContinue`);
  console.log(
    `    git clone --branch ${branch} --depth 1 ${base}/${peer.name}.git`,
  );
  console.log(`    Test-Path ".\\${peer.name}\\${peer.markers[0] ?? "packages"}"`);
  console.log("  Or run: .\\scripts\\repair-harness-sibling.ps1");
  console.log("  Or: node .\\scripts\\diagnose-peers.mjs");
  console.log("");
}

/** Windows: ENVOY_HARNESS_DIR points at a good monorepo; replace broken ../envoy-harness with a junction. */
function tryHarnessJunction(peer) {
  if (peer.name !== "envoy-harness" || process.platform !== "win32") return false;
  if (process.env.ENVOYHOME_HARNESS_JUNCTION === "0") return false;
  const override = (process.env.ENVOY_HARNESS_DIR ?? "").trim();
  if (!override) return false;
  const target = path.resolve(override);
  if (!peerLayoutReady(target, peer)) return false;
  const link = siblingPath(peer.name);
  try {
    if (existsSync(link)) {
      rmSync(link, { recursive: true, force: true });
    }
    console.log(`fetch-peers: junction ../envoy-harness -> ${target}`);
    execFileSync("cmd", ["/c", "mklink", "/J", link, target], {
      stdio: ["ignore", "inherit", "inherit"],
    });
    return localPeerReady(peer);
  } catch (error) {
    console.log(
      `fetch-peers: could not create harness junction (${error instanceof Error ? error.message : error})`,
    );
    return false;
  }
}

function ensurePeer(peer, { required }) {
  if (localPeerReady(peer)) {
    console.log(`fetch-peers: using local ../${peer.name}`);
    return { name: peer.name, status: "local" };
  }

  const expectedRoot = siblingPath(peer.name);
  if (existsSync(expectedRoot)) {
    if (tryHarnessJunction(peer)) {
      console.log(`fetch-peers: using local ../${peer.name} (via ENVOY_HARNESS_DIR junction)`);
      return { name: peer.name, status: "local" };
    }
    failLayout(peer, expectedRoot);
    if (required) process.exit(1);
    return { name: peer.name, status: "skipped" };
  }
  if (noGit) {
    if (required) {
      console.error(`fetch-peers FAIL — missing required sibling ../${peer.name}`);
      console.error(`  Expected folder: ${expectedRoot}`);
      console.error("  ENVOYHOME_PEERS_NO_GIT=1 — place a checkout beside EnvoyHome, then re-run.");
      process.exit(1);
    }
    console.log(`fetch-peers: optional ../${peer.name} missing (skipped; NO_GIT).`);
    return { name: peer.name, status: "skipped" };
  }

  console.log(
    `fetch-peers: local ../${peer.name} missing — cloning from ${base} (${branch}, depth ${depth})` +
      (configuredBase ? "" : " [default public base]"),
  );
  try {
    clonePeer(peer.name, { base, branch, depth });
  } catch (error) {
    if (required) {
      console.error(`fetch-peers FAIL — could not clone ${peer.name}:`);
      console.error(error instanceof Error ? error.message : String(error));
      console.error(`  Would clone into: ${expectedRoot}`);
      console.error("");
      console.error("Place a local checkout beside EnvoyHome, or set ENVOYHOME_PEERS_GIT_BASE, e.g.");
      console.error('  $env:ENVOYHOME_PEERS_GIT_BASE = "git@github.com:YOUR_ORG"   # PowerShell');
      console.error("  export ENVOYHOME_PEERS_GIT_BASE='git@github.com:YOUR_ORG'  # bash");
      console.error(`  then: node ./scripts/fetch-peers.mjs`);
      console.error("  Or run: node ./scripts/diagnose-peers.mjs");
      process.exit(1);
    }
    console.log(
      `fetch-peers: optional ../${peer.name} not cloned (${error instanceof Error ? error.message : String(error)}).`,
    );
    return { name: peer.name, status: "skipped" };
  }

  if (!localPeerReady(peer) && required) {
    failLayout(peer, expectedRoot);
    process.exit(1);
  }
  return { name: peer.name, status: "cloned" };
}

const results = [];
for (const peer of REQUIRED_PEERS) {
  results.push(ensurePeer(peer, { required: true }));
}
for (const peer of OPTIONAL_PEERS) {
  results.push(ensurePeer(peer, { required: false }));
}

const summary = results.map((r) => `${r.name}=${r.status}`).join(", ");
console.log(`fetch-peers OK — ${summary}`);
console.log(`  (siblings under ${PARENT_DIR})`);
