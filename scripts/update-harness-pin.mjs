#!/usr/bin/env node
/**
 * Bump the tracked envoy-harness commit (Oasis versions live in that repo).
 *
 * Usage:
 *   pnpm harness:update                    # use ../envoy-harness HEAD
 *   pnpm harness:update <full-sha>        # explicit commit
 *   pnpm harness:update --no-test
 *   pnpm harness:update --stage           # restage desktop bundle
 *   pnpm harness:update --dry-run
 *   pnpm harness:update --latest     # envoy-harness main (git ls-remote)
 */

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ensureHarnessAtCommit,
  DEFAULT_HARNESS_REPO_URL,
  HARNESS_PIN_FILE,
  readHarnessHead,
  repoRoot,
} from "./lib/harness-pin.mjs";
import {
  latestHarnessCommit,
  resolveLatestHarnessCommitForPack,
} from "./lib/packaging-harness.mjs";

const root = repoRoot;
const siblingHarness = join(root, "..", "envoy-harness");

const args = process.argv.slice(2);
let commit = "";
let noTest = false;
let stage = false;
let dryRun = false;
let useLatest = false;

for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (a === "--no-test") noTest = true;
  else if (a === "--stage") stage = true;
  else if (a === "--dry-run") dryRun = true;
  else if (a === "--latest") useLatest = true;
  else if (!a.startsWith("-") && !commit) commit = a.trim();
  else {
    console.error(`harness:update: unknown argument: ${a}`);
    process.exit(2);
  }
}

function run(cmd, cmdArgs, opts = {}) {
  const cwd = opts.cwd ?? root;
  console.log(`$ ${cmd} ${cmdArgs.join(" ")}`);
  if (dryRun) return "";
  const res = spawnSync(cmd, cmdArgs, {
    cwd,
    stdio: opts.capture ? ["ignore", "pipe", "inherit"] : "inherit",
    encoding: "utf8",
    shell: process.platform === "win32",
    env: (() => {
      const env = { ...process.env };
      delete env.CI;
      return env;
    })(),
  });
  if (res.status !== 0) {
    console.error(
      `harness:update: command failed (exit ${res.status ?? "unknown"}): ${cmd} ${cmdArgs.join(" ")}`,
    );
    process.exit(res.status ?? 1);
  }
  return String(res.stdout ?? "").trim();
}

function resolveSiblingHead() {
  const res = spawnSync("git", ["-C", siblingHarness, "rev-parse", "HEAD"], {
    encoding: "utf8",
  });
  if (res.status !== 0) {
    console.error(
      `harness:update: ../envoy-harness is missing or not a git checkout.\n` +
        `  Clone ${DEFAULT_HARNESS_REPO_URL} or pass a full commit SHA.`,
    );
    process.exit(1);
  }
  return res.stdout.trim();
}

const harnessUrl = process.env.ENVOY_HARNESS_REPO_URL?.trim() || DEFAULT_HARNESS_REPO_URL;

if (useLatest) {
  try {
    commit = latestHarnessCommit(harnessUrl);
  } catch (err) {
    const fallback = resolveLatestHarnessCommitForPack(process.env);
    commit = fallback.commit;
    console.warn(
      `harness:update: git ls-remote failed (${err instanceof Error ? err.message : err}); using ${fallback.from}.`,
    );
  }
} else if (!commit) {
  commit = resolveSiblingHead();
}
if (!/^[0-9a-f]{40}$/.test(commit)) {
  console.error("harness:update: pass a full 40-character envoy-harness commit SHA or --latest.");
  process.exit(2);
}

const before = readFileSync(HARNESS_PIN_FILE, "utf8").trim();
console.log(`harness:update: envoy-harness pin ${before.slice(0, 12)}… → ${commit.slice(0, 12)}…${dryRun ? " (dry-run)" : ""}`);
console.log("  Oasis @oasiswww/* versions are defined in that harness commit — do not pin Oasis in EnvoyHome.");

if (!dryRun) {
  writeFileSync(HARNESS_PIN_FILE, `${commit}\n`, "utf8");
  const already = readHarnessHead(siblingHarness) === commit;
  try {
    const result = ensureHarnessAtCommit({ dest: siblingHarness, url: harnessUrl, commit });
    if (result.skipped || already) {
      console.log(
        `harness:update: ../envoy-harness already @ ${commit.slice(0, 12)}… (skipping network checkout)`,
      );
    } else {
      console.log(`harness:update: checked out ../envoy-harness @ ${commit.slice(0, 12)}…`);
    }
  } catch (err) {
    console.error(
      `harness:update: could not check out ../envoy-harness at ${commit.slice(0, 12)}…`,
    );
    console.error(err instanceof Error ? err.message : String(err));
    console.error(
      "  Offline? Set ENVOYHOME_HARNESS_UPDATE=0 and ensure ../envoy-harness matches scripts/envoy-harness.pin.",
    );
    process.exit(1);
  }
}

run("pnpm", ["install"], { cwd: siblingHarness });
run("pnpm", ["install"]);
run("node", [join(dirname(fileURLToPath(import.meta.url)), "ensure-harness-deps.mjs")]);
run("pnpm", ["peers:check"]);

const harnessPkg = JSON.parse(
  readFileSync(join(siblingHarness, "packages", "envoy-harness", "package.json"), "utf8"),
);
const oasisVer = harnessPkg.dependencies?.["@oasiswww/browser"] ?? "(see harness package.json)";
console.log(`harness:update: harness declares @oasiswww/browser ${oasisVer}`);

run("pnpm", ["--filter", "@envoyhome/daemon", "build"]);

if (!noTest) {
  run("pnpm", ["--filter", "@envoyhome/daemon", "exec", "node", "--test", "test/harness-oasis-bridge.test.ts", "test/browser-request-policy.test.ts"]);
  run("pnpm", ["--filter", "@envoyhome/daemon", "run", "test:browser-oasis"]);
}

if (stage) {
  run("node", ["scripts/stage-desktop-bundle.mjs"]);
}

console.log(
  dryRun
    ? "harness:update: dry-run complete."
    : "harness:update: done. Commit scripts/envoy-harness.pin and pnpm-lock.yaml.",
);