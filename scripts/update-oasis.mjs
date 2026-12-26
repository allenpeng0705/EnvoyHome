#!/usr/bin/env node
// Update the pinned Oasis browser SDK, then verify it.
//
// Usage:
//   pnpm oasis:update 0.1.0-prealpha.15
//   pnpm oasis:update --latest            # read dist-tag "@latest" from the registry
//   pnpm oasis:update <version> --stage   # also restage the desktop daemon bundle
//   pnpm oasis:update <version> --dry-run
//
// Options: --latest  --stage  --no-test  --dry-run  --version <v>

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const daemonPkgPath = join(root, "packages", "daemon", "package.json");

const args = process.argv.slice(2);
let version = "";
let latest = false;
let stage = false;
let noTest = false;
let dryRun = false;
for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (a === "--latest") latest = true;
  else if (a === "--stage") stage = true;
  else if (a === "--no-test") noTest = true;
  else if (a === "--dry-run") dryRun = true;
  else if (a === "--version") version = String(args[++i] ?? "");
  else if (!a.startsWith("-") && !version) version = a;
  else {
    console.error(`oasis:update: unknown argument: ${a}`);
    process.exit(2);
  }
}

function run(cmd, cmdArgs, opts = {}) {
  console.log(`$ ${cmd} ${cmdArgs.join(" ")}`);
  if (dryRun) return "";
  const res = spawnSync(cmd, cmdArgs, {
    cwd: root,
    stdio: opts.capture ? ["ignore", "pipe", "inherit"] : "inherit",
    encoding: "utf8",
    shell: process.platform === "win32",
    env: (() => {
      const env = { ...process.env };
      // pnpm strict-mode trap (conventions R9)
      delete env.CI;
      return env;
    })(),
  });
  if (res.status !== 0) {
    console.error(`oasis:update: command failed (exit ${res.status ?? "unknown"}): ${cmd} ${cmdArgs.join(" ")}`);
    process.exit(res.status ?? 1);
  }
  return String(res.stdout ?? "").trim();
}

if (!version && latest) {
  const out = run("npm", ["view", "@oasiswww/browser", "version"], { capture: true });
  const lines = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  version = lines.at(-1) ?? "";
}
if (!version) {
  console.error("Usage: pnpm oasis:update <version> | pnpm oasis:update --latest");
  process.exit(2);
}
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`oasis:update: not an exact version: ${version}. Pass e.g. 0.1.0-prealpha.15.`);
  process.exit(2);
}

const before = JSON.parse(readFileSync(daemonPkgPath, "utf8"));
const current = before.dependencies?.["@oasiswww/browser"] ?? "(not pinned)";
console.log(`oasis:update: @oasiswww/browser ${current} → ${version}${dryRun ? " (dry-run)" : ""}`);

run("pnpm", ["--filter", "@envoyhome/daemon", "add", "--save-exact", `@oasiswww/browser@${version}`]);

if (!dryRun) {
  const after = JSON.parse(readFileSync(daemonPkgPath, "utf8"));
  const got = after.dependencies?.["@oasiswww/browser"];
  if (got !== version) {
    console.error(`oasis:update: package.json is ${got} after install, expected ${version}`);
    process.exit(1);
  }
  console.log("oasis:update: package.json + pnpm-lock.yaml updated (commit both).");
}

run("pnpm", ["--filter", "@envoyhome/daemon", "build"]);

if (!noTest) {
  run("pnpm", ["--filter", "@envoyhome/daemon", "run", "test:browser-oasis"]);
  console.log("oasis:update: live Oasis tests passed.");
}

if (stage) {
  run("node", ["scripts/stage-desktop-bundle.mjs"]);
  console.log("oasis:update: desktop daemon bundle restaged.");
}

console.log(
  stage || dryRun
    ? "oasis:update: done."
    : "oasis:update: done. Rebuild desktop installers (./scripts/build-desktop.sh macos or .\\scripts\\build-desktop.ps1) to ship it.",
);
