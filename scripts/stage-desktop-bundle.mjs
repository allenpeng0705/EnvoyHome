/**
 * Stage what the desktop installer scripts ship beside the Tauri app
 * (EnvoyCoder `stage-desktop-bundle.mjs` pattern, slimmed for EnvoyHome).
 *
 *   * a Node runtime — the shell starts the daemon with this binary
 *   * the packaged daemon (`dist-daemon/` → `resources/daemon/`)
 *
 * Env:
 *   ENVOYHOME_NODE_VERSION   Node runtime to download (default 22.19.0)
 *   FETCH_NODE_SIDECAR=1     re-download Node even if already staged
 *   ENVOYHOME_SKIP_PEERS=1   skip peers:check (local debug only — not for release)
 *   REQUIRE_PUSH_CREDENTIALS  default 1 — fail if push-config.json exists but
 *                             AuthKey / service-account secrets are missing
 *                             (EnvoyMesh stage-tauri-push-credentials pattern).
 *                             Set 0 to allow packaging without push.
 *   ENVOY_HARNESS_DIR         use this checkout instead of cloning the pin
 *   ENVOY_HARNESS_COMMIT      full sha override of scripts/envoy-harness.pin
 *   ENVOY_HARNESS_REPO_URL    clone URL (default allenpeng0705/envoy-harness)
 *   ENVOYHOME_HARNESS_FORCE_PIN=1  re-checkout the pin even if ../envoy-harness exists
 *   ENVOYHOME_HARNESS_UPDATE=latest|1  resolve envoy-harness main via git ls-remote before staging
 *                                     (Oasis @oasiswww/* versions come from that harness commit)
 *   ENVOYHOME_HARNESS_UPDATE=0         use scripts/envoy-harness.pin only (no latest fetch)
 *   ENVOYHOME_OASIS_UPDATE            deprecated — use ENVOYHOME_HARNESS_UPDATE
 */

import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

import {
  ensureHarnessAtCommit,
  DEFAULT_HARNESS_REPO_URL,
  HARNESS_PIN_FILE,
  readHarnessCommit,
} from "./lib/harness-pin.mjs";
import { resolvePackHarnessCommit } from "./lib/packaging-harness.mjs";
import {
  oasisNativePackageName,
  oasisRuntimeProblemInDaemonBundle,
  readOasisVersionsFromHarness,
} from "./lib/oasis-runtime.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const resources = path.join(root, "apps", "desktop", "src-tauri", "resources");
const nodeVersion = process.env.ENVOYHOME_NODE_VERSION ?? "22.19.0";
const requirePush = (process.env.REQUIRE_PUSH_CREDENTIALS ?? "1").trim() !== "0";
const harnessUrl = process.env.ENVOY_HARNESS_REPO_URL?.trim() || DEFAULT_HARNESS_REPO_URL;
const FULL_COMMIT = /^[0-9a-f]{40}$/;

function say(line) {
  process.stdout.write(`${line}\n`);
}

function fail(line) {
  process.stderr.write(`${line}\n`);
  process.exit(1);
}

function whichOnPath(base) {
  if (process.platform === "win32") {
    const result = spawnSync("where.exe", [base], { encoding: "utf8" });
    if (result.status !== 0) return null;
    return (
      (result.stdout ?? "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.length > 0) ?? null
    );
  }
  const result = spawnSync("sh", ["-c", `command -v ${base}`], { encoding: "utf8" });
  if (result.status !== 0) return null;
  const hit = (result.stdout ?? "").trim();
  return hit.length > 0 ? hit : null;
}

/**
 * Spawn a toolchain command.
 *
 * On Windows, `.exe` / `process.execPath` must be spawned directly (no cmd.exe).
 * `cmd /S /C "C:\Program Files\..."` strips the outer quotes and leaves
 * `C:\Program` — which is exactly the `'C:\Program' is not recognized` failure
 * seen when invoking a child Node tool via `spawnTool(process.execPath, …)`.
 *
 * `.cmd` / `.bat` (e.g. pnpm.cmd) still go through cmd.exe with careful quoting.
 */
function spawnTool(cmd, args, options = {}) {
  const cwd = options.cwd;
  const stdio = options.stdio ?? "inherit";
  const env = options.env;

  if (process.platform !== "win32") {
    return spawnSync(cmd, args, { cwd, stdio, env });
  }

  let resolved = cmd;
  if (!/[\\/]/.test(cmd) && !/\.(cmd|exe|bat)$/i.test(cmd)) {
    resolved =
      whichOnPath(cmd) ??
      whichOnPath(`${cmd}.cmd`) ??
      whichOnPath(`${cmd}.exe`) ??
      cmd;
  }

  const isExe =
    resolved === process.execPath ||
    /\.exe$/i.test(resolved) ||
    /\.exe$/i.test(cmd);

  if (isExe) {
    return spawnSync(resolved, args, { cwd, stdio, env, windowsHide: true });
  }

  const quote = (value) => {
    if (!/[ \t"]/.test(value)) return value;
    return `"${String(value).replace(/"/g, '""')}"`;
  };
  // Leading extra quote: cmd /S strips one pair; keeps paths with spaces intact.
  const line = `"${[resolved, ...args].map(quote).join(" ")}"`;
  return spawnSync(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", line], {
    cwd,
    stdio,
    env,
    windowsVerbatimArguments: true,
  });
}

function run(cmd, args, options = {}) {
  const result = spawnTool(cmd, args, options);
  if (result.error) fail(`${cmd} failed to start: ${result.error.message}`);
  if (result.status !== 0) fail(`${cmd} ${args.join(" ")} exited ${result.status}`);
}

function host() {
  const arch = process.arch === "x64" ? "x64" : process.arch === "arm64" ? "arm64" : "";
  if (!arch) fail(`Unsupported architecture: ${process.arch}`);
  if (process.platform === "darwin") {
    return { platform: "darwin", arch, nodeName: path.join("bin", "node") };
  }
  if (process.platform === "linux") {
    return { platform: "linux", arch, nodeName: path.join("bin", "node") };
  }
  if (process.platform === "win32") {
    return { platform: "win", arch, nodeName: "node.exe" };
  }
  fail(`Unsupported platform: ${process.platform}`);
}

async function download(url, dest) {
  const response = await fetch(url);
  if (!response.ok || !response.body) fail(`Could not download ${url} (${response.status}).`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(dest));
}

async function stageNode() {
  const info = host();
  const destDir = path.join(resources, "node-runtime");
  const dest = path.join(destDir, info.nodeName);
  if (existsSync(dest) && process.env.FETCH_NODE_SIDECAR !== "1") {
    say(
      `Node runtime already staged (${execFileSync(dest, ["--version"], { encoding: "utf8" }).trim()}).`,
    );
    return;
  }
  say(`Downloading Node ${nodeVersion}…`);
  // Fresh tree so a prior arch/platform leftover cannot shadow the binary we need.
  rmSync(destDir, { recursive: true, force: true });
  mkdirSync(destDir, { recursive: true });
  const stamp = path.join(tmpdir(), `envoyhome-node-${nodeVersion}-${info.platform}-${info.arch}`);
  rmSync(stamp, { recursive: true, force: true });
  mkdirSync(stamp, { recursive: true });
  const folder = `node-v${nodeVersion}-${info.platform}-${info.arch}`;
  const archive = info.platform === "win" ? `${folder}.zip` : `${folder}.tar.gz`;
  const file = path.join(stamp, archive);
  await download(`https://nodejs.org/dist/v${nodeVersion}/${archive}`, file);
  // Windows 10+ tar handles .zip; macOS/Linux use .tar.gz.
  run("tar", ["-xf", file, "-C", stamp]);
  const extracted = path.join(stamp, folder, info.nodeName);
  if (!existsSync(extracted)) fail(`The Node archive did not contain ${info.nodeName}.`);
  mkdirSync(path.dirname(dest), { recursive: true });
  copyFileSync(extracted, dest);
  if (process.platform !== "win32") chmodSync(dest, 0o755);
  rmSync(stamp, { recursive: true, force: true });
  const ver = execFileSync(dest, ["--version"], { encoding: "utf8" }).trim();
  say(`Node runtime staged at ${path.relative(root, dest)} (${ver}).`);
}

function peersHint() {
  const parent = path.dirname(root);
  return [
    "EnvoyHome still needs a sibling EnvoyMesh checkout (linked @envoymesh/* — not on npm):",
    `  ${parent}/EnvoyMesh`,
    "",
    "Prefer local siblings beside EnvoyHome (EnvoyMesh + envoy-harness). Then:",
    "  pnpm peers:fetch && pnpm peers:check",
    "  # Windows: .\\scripts\\fetch-peers.ps1 ; .\\scripts\\peers-check.ps1",
    "",
    "fetch-peers uses local copies first; if missing it clones from",
    "ENVOYHOME_PEERS_GIT_BASE or https://github.com/allenpeng0705.",
    "envoy-harness is also auto-checked out from scripts/envoy-harness.pin when missing.",
  ].join("\n");
}

/**
 * Ensure ../envoy-harness exists at the pinned commit (EnvoyCoder pattern).
 * Packagers do not need to clone harness manually — this does it.
 *
 * @returns {string} absolute path to the envoy-harness repo root
 */
function applyPackHarnessPin() {
  const oasisLegacy = (process.env.ENVOYHOME_OASIS_UPDATE ?? "").trim();
  if (oasisLegacy) {
    fail(
      "ENVOYHOME_OASIS_UPDATE is deprecated. Oasis versions come from envoy-harness — use ENVOYHOME_HARNESS_UPDATE=latest instead.",
    );
  }
  let selection;
  try {
    selection = resolvePackHarnessCommit();
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  if (selection.source === "latest" && process.env.ENVOYHOME_WRITE_HARNESS_PIN !== "0") {
    writeFileSync(HARNESS_PIN_FILE, `${selection.commit}\n`, "utf8");
    say(
      `ENVOYHOME_HARNESS_UPDATE=latest → pin ${selection.commit.slice(0, 12)}… (set ENVOYHOME_WRITE_HARNESS_PIN=0 to skip writing the pin file)`,
    );
  }
  process.env.ENVOY_HARNESS_COMMIT = selection.commit;
  return selection;
}

function ensureHarnessCheckout() {
  const overrideDir = (process.env.ENVOY_HARNESS_DIR ?? "").trim();
  const sibling = path.join(root, "..", "envoy-harness");
  const pkgRel = path.join("packages", "envoy-harness", "package.json");

  if (overrideDir) {
    if (!existsSync(path.join(overrideDir, pkgRel))) {
      fail(`ENVOY_HARNESS_DIR is not an envoy-harness checkout: ${overrideDir}`);
    }
    say(`Using ENVOY_HARNESS_DIR=${overrideDir} (not fetching the pin).`);
    return path.resolve(overrideDir);
  }

  const pin = applyPackHarnessPin();

  const forcePin =
    process.env.ENVOYHOME_HARNESS_FORCE_PIN === "1" ||
    (pin.source === "latest" && !pin.from.includes("offline"));
  const siblingOk = existsSync(path.join(sibling, pkgRel));
  let head = "";
  if (siblingOk) {
    try {
      head = execFileSync("git", ["-C", sibling, "rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim();
    } catch {
      head = "";
    }
  }

  if (siblingOk && head === pin.commit && !forcePin) {
    say(`Using ../envoy-harness @ ${head.slice(0, 12)}… (matches ${pin.from}).`);
    return sibling;
  }

  if (siblingOk && head && head !== pin.commit) {
    say(
      `../envoy-harness at ${head.slice(0, 12)}… ≠ selected ${pin.commit.slice(0, 12)}… (${pin.from}) — checking out selected commit.`,
    );
  } else {
    say(
      `Checking out envoy-harness ${pin.commit.slice(0, 12)}… (${pin.from}) into ../envoy-harness…`,
    );
  }
  try {
    const checked = ensureHarnessAtCommit({
      dest: sibling,
      url: harnessUrl,
      commit: pin.commit,
    });
    if (checked.skipped || checked.inPlace) {
      const how = checked.skipped ? "already at pin" : "updated in place";
      say(`  ✓ envoy-harness @ ${pin.commit.slice(0, 12)}… (${how})`);
      return sibling;
    }
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  say(`  ✓ envoy-harness @ ${pin.commit.slice(0, 12)} (branch ${process.env.ENVOYHOME_PEER_BRANCH || "main"})`);
  return sibling;
}

function ensurePeers() {
  // Harness first — auto-clone from pin so packagers need not clone it by hand.
  // build-desktop.sh / .ps1 already run fetch-peers + peers-check; this remains
  // the safety net for `pnpm desktop:stage` and other direct callers.
  ensureHarnessCheckout();

  if (process.env.ENVOYHOME_SKIP_PEERS === "1") {
    say("ENVOYHOME_SKIP_PEERS=1 — skipping peers:check (not for release builds).");
    return;
  }
  const check = path.join(root, "scripts", "peers-check.mjs");
  const fetch = path.join(root, "scripts", "fetch-peers.mjs");
  if (!existsSync(check)) return;

  say("Checking peer checkouts (EnvoyMesh + envoy-harness)…");
  let ok = spawnSync(process.execPath, [check], { cwd: root, stdio: "inherit" }).status === 0;
  if (ok) return;

  // Local siblings first; clone only what is still missing (Node — no bash).
  if (existsSync(fetch)) {
    say("peers:check failed — trying fetch-peers (local first, then git)…");
    const fetched = spawnSync(process.execPath, [fetch], { cwd: root, stdio: "inherit" });
    if (fetched.status === 0) {
      ensureHarnessCheckout();
      ok = spawnSync(process.execPath, [check], { cwd: root, stdio: "inherit" }).status === 0;
      if (ok) return;
    }
  }

  fail(`peers:check failed.\n\n${peersHint()}`);
}

/** Build envoy-harness so esbuild can embed it into the daemon package. */
function ensureHarnessBuilt() {
  const harnessRoot = ensureHarnessCheckout();
  const harnessDist = path.join(harnessRoot, "packages", "envoy-harness", "dist");
  say("Building envoy-harness (embedded into the daemon bundle)…");
  // Plain install, never `--frozen-lockfile`: the harness lockfile records the
  // `@envoymesh/*` sibling overrides as absolute `file:/…` paths (pnpm 10), so
  // frozen mode only passes on the machine that generated it. Re-resolving those
  // few specifiers is what makes a clean checkout work anywhere.
  run("pnpm", ["install"], { cwd: harnessRoot });
  // Use the harness's own build graph (`scripts/build-workspace.mjs`), not
  // `pnpm -r build`: `file:` workspace deps are not ordering edges, so `-r`
  // builds envoy-harness-tui before envoy-harness-client on a clean checkout.
  run("pnpm", ["run", "build"], { cwd: harnessRoot });
  if (!existsSync(harnessDist)) {
    fail(`envoy-harness build did not produce ${harnessDist}.`);
  }
  say("  ✓ envoy-harness dist ready");
}

/** EnvoyCoder-style: linked EnvoyMesh must already have dist/ (not auto-built here). */
function ensureMeshBuilt() {
  const meshReuse = path.join(
    root,
    "..",
    "EnvoyMesh",
    "packages",
    "reuse-host",
    "dist",
  );
  if (!existsSync(meshReuse)) {
    fail(
      "EnvoyMesh packages are linked but not built (missing ../EnvoyMesh/packages/reuse-host/dist).\n" +
        "  From the EnvoyMesh sibling (npm workspaces):\n" +
        "    cd ../EnvoyMesh && npm install && npx tsc -b packages/protocol packages/identity packages/network packages/api packages/host-connect packages/reuse-host\n" +
        "  Then re-run staging.",
    );
  }
}

function ensureWorkspaceBuilt() {
  ensureMeshBuilt();
  ensureHarnessBuilt();
  // Daemon + its workspace deps only (not a full `pnpm -r build`).
  say("Building @envoyhome/daemon and workspace dependencies…");
  run("pnpm", ["--filter", "@envoyhome/daemon...", "build"], { cwd: root });
  const daemonBin = path.join(root, "packages", "daemon", "dist", "bin", "envoyhome-daemon.js");
  if (!existsSync(daemonBin)) {
    fail("Daemon build finished, but packages/daemon/dist/bin/envoyhome-daemon.js is missing.");
  }
}

function stageDaemon() {
  ensureWorkspaceBuilt();
  say("Packaging the daemon for the installer…");
  run("pnpm", ["--filter", "@envoyhome/desktop", "run", "daemon:package"], {
    cwd: root,
    env: { ...process.env, ENVOYHOME_DAEMON_PACKAGE: "1" },
  });
  const built = path.join(root, "apps", "desktop", "dist-daemon", "main.mjs");
  if (!existsSync(built)) fail("The daemon bundle was not written (dist-daemon/main.mjs).");
  const text = readFileSync(built, "utf8");
  // Fail closed if workspace imports survived packaging (installer has no checkout).
  if (/from\s+["']@envoyhome\//.test(text) || /from\s+["']@envoymesh\//.test(text) ||
      /import\s*\(\s*["']@envoyhome\//.test(text) || /import\s*\(\s*["']@envoymesh\//.test(text)) {
    fail("The packaged daemon still imports a workspace package. It would not start inside the installer.");
  }
  const destDir = path.join(resources, "daemon");
  rmSync(destDir, { recursive: true, force: true });
  cpSync(path.dirname(built), destDir, { recursive: true, dereference: true });
  if (!existsSync(path.join(destDir, "main.mjs"))) {
    fail("Staged resources/daemon/main.mjs is missing.");
  }
  if (!existsSync(path.join(destDir, "node_modules"))) {
    fail("The packaged daemon has no node_modules beside it.");
  }
  const harnessRoot = path.join(root, "..", "envoy-harness");
  const harnessPkg = path.join(harnessRoot, "packages", "envoy-harness", "package.json");
  const pin = readHarnessCommit();
  const oasisVersions = readOasisVersionsFromHarness(harnessPkg);
  writeFileSync(
    path.join(destDir, "harness-oasis-build-info.json"),
    `${JSON.stringify(
      {
        harness: { commit: pin.commit, from: pin.from, source: pin.source },
        oasis: oasisVersions,
        packagedAt: new Date().toISOString(),
        platform: `${process.platform}-${process.arch}`,
      },
      null,
      2,
    )}\n`,
  );
}

/**
 * Stage APNs + FCM credentials for the packaged daemon (EnvoyMesh
 * `stage-tauri-push-credentials` pattern).
 *
 * Destination: resources/push/
 *   push-config.json          — paths rewritten to basenames
 *   AuthKey_*.p8              — APNs
 *   serviceAccountKey.json    — FCM
 *
 * At runtime the Tauri shell sets ENVOYHOME_PUSH_CONFIG to the staged
 * push-config.json; the daemon resolves relative key paths against that dir.
 */
function stagePushCredentials() {
  const dest = path.join(resources, "push");
  const candidates = [
    path.join(root, "push-config.json"),
    path.join(homedir(), ".envoyhome", "push-config.json"),
  ];
  const configSrc = candidates.find((p) => existsSync(p));
  if (!configSrc) {
    // Match EnvoyMesh: missing config → skip (CI without secrets still packages).
    // Keep resources/push/ present so tauri.conf.bundle.json globs do not fail.
    say(
      "No push-config.json at repo root or ~/.envoyhome — skipping push credential staging.",
    );
    say("  Drop push-config.json + AuthKey_*.p8 + serviceAccountKey.json at the repo root, then re-run.");
    rmSync(dest, { recursive: true, force: true });
    mkdirSync(dest, { recursive: true });
    writeFileSync(
      path.join(dest, ".keep"),
      "# No push credentials staged (no push-config.json found). Packaging continues without push.\n",
    );
    return;
  }

  /** @type {{ apns?: Record<string, unknown>; fcm?: Record<string, unknown> }} */
  let raw;
  try {
    raw = JSON.parse(readFileSync(configSrc, "utf8"));
  } catch (err) {
    fail(`Could not parse ${configSrc}: ${err instanceof Error ? err.message : String(err)}`);
  }

  const keyRel =
    (typeof raw.apns?.keyPath === "string" && raw.apns.keyPath.trim()) ||
    "AuthKey_LKPCR48WHW.p8";
  const saRel =
    (typeof raw.fcm?.serviceAccountJsonPath === "string" &&
      raw.fcm.serviceAccountJsonPath.trim()) ||
    "serviceAccountKey.json";
  const keyBase = path.basename(keyRel);
  const saBase = path.basename(saRel);
  const configDir = path.dirname(configSrc);

  function resolveSecret(relOrAbs, baseName) {
    if (path.isAbsolute(relOrAbs) && existsSync(relOrAbs)) return relOrAbs;
    const besideConfig = path.join(configDir, baseName);
    if (existsSync(besideConfig)) return besideConfig;
    const atRoot = path.join(root, baseName);
    if (existsSync(atRoot)) return atRoot;
    const firebaseFallback = path.join(root, "firebase-service-account.json");
    if (baseName === saBase && existsSync(firebaseFallback)) return firebaseFallback;
    return null;
  }

  const keySrc = resolveSecret(keyRel, keyBase);
  const saSrc = resolveSecret(saRel, saBase);

  say(`Staging push credentials from ${path.relative(root, configSrc) || configSrc}…`);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });

  // Rewrite absolute packager paths → basenames so the installed app resolves
  // against resources/push/ (loadPushConfig baseDir = dirname(ENVOYHOME_PUSH_CONFIG)).
  const staged = structuredClone(raw);
  if (!staged.apns) staged.apns = {};
  if (!staged.fcm) staged.fcm = {};
  staged.apns.keyPath = keyBase;
  staged.fcm.serviceAccountJsonPath = saBase;
  staged._comment_staged =
    "Staged by scripts/stage-desktop-bundle.mjs for the desktop installer. Relative paths resolve beside this file.";
  writeFileSync(path.join(dest, "push-config.json"), `${JSON.stringify(staged, null, 2)}\n`);
  say(`  ✓ push-config.json → ${path.relative(root, dest)}/`);

  let missing = 0;
  function copySecret(src, destName, label) {
    if (!src) {
      say(`  ⚠ Missing ${label}`);
      missing += 1;
      return;
    }
    copyFileSync(src, path.join(dest, destName));
    try {
      chmodSync(path.join(dest, destName), 0o600);
    } catch {
      // Windows may ignore mode bits.
    }
    say(`  ✓ ${destName}`);
  }
  copySecret(keySrc, keyBase, `APNs AuthKey (${keyBase})`);
  copySecret(saSrc, saBase, `FCM service account (${saBase})`);

  if (missing > 0) {
    const msg = `push-config.json references secrets that were not found (expected ${keyBase} + ${saBase} beside the config or at the repo root)`;
    if (requirePush) fail(`${msg} (REQUIRE_PUSH_CREDENTIALS=1)`);
    say(`  ⚠ ${msg} — packaged app will not send push until they are present.`);
  } else {
    say("  Push credentials staged (APNs + FCM).");
  }
}


say("Staging the desktop bundle…");
mkdirSync(resources, { recursive: true });
ensurePeers();
await stageNode();
stageDaemon();
function checkStagedOasis() {
  const daemonDir = path.join(resources, "daemon");
  const problem = oasisRuntimeProblemInDaemonBundle(daemonDir);
  if (problem) {
    fail(
      `Staged daemon cannot load Oasis (managed browser would be missing in the installer). ${problem}`,
    );
  }
  const nativeName = oasisNativePackageName();
  if (!nativeName) {
    fail(
      `Oasis packaging supports macOS arm64 and Windows x64/x64/arm64 only (got ${process.platform}-${process.arch}).`,
    );
  }
  const scope = nativeName.startsWith("@") ? nativeName.split("/")[0].slice(1) : "";
  const pkg = nativeName.includes("/") ? nativeName.split("/")[1] : nativeName;
  const platDir = path.join(daemonDir, "node_modules", `@${scope}`, pkg);
  if (!existsSync(platDir)) {
    fail(`Packaged daemon is missing ${nativeName} (Oasis native runtime for this host).`);
  }
  say(`Oasis runtime OK on staged daemon (${nativeName}).`);
}
checkStagedOasis();
function checkStagedSkills() {
  const src = path.join(root, "packages", "daemon", "skills-samples");
  const dest = path.join(resources, "daemon", "skills-samples");
  const ids = readdirSync(src, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  if (ids.length === 0) fail("No skill samples found to stage.");
  for (const id of ids) {
    if (!existsSync(path.join(dest, id, "SKILL.md"))) {
      fail(`Packaged daemon is missing skill sample: skills-samples/${id}/SKILL.md`);
    }
  }
  say(`Staged ${ids.length} skill samples beside the daemon.`);
}
checkStagedSkills();
function checkStagedHarnessSkills() {
  const dest = path.join(resources, "daemon", "skills-harness");
  if (!existsSync(dest)) {
    fail(
      "Packaged daemon is missing skills-harness/ — rebuild with daemon:package after envoy-harness checkout.",
    );
  }
  const ids = readdirSync(dest, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  if (ids.length === 0) {
    fail("Packaged daemon skills-harness/ is empty.");
  }
  for (const id of ids) {
    if (!existsSync(path.join(dest, id, "SKILL.md"))) {
      fail(`Packaged daemon is missing harness skill: skills-harness/${id}/SKILL.md`);
    }
  }
  const manifestPath = path.join(dest, "manifest.json");
  if (!existsSync(manifestPath)) {
    fail("Packaged daemon skills-harness/manifest.json is missing.");
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch {
    fail("Packaged daemon skills-harness/manifest.json is invalid JSON.");
  }
  const pin = readHarnessCommit();
  const manifestCommit = (manifest.harnessCommit ?? "").trim();
  if (!FULL_COMMIT.test(manifestCommit)) {
    fail("Packaged daemon skills-harness/manifest.json must include harnessCommit (40-char sha).");
  }
  if (manifestCommit !== pin.commit) {
    fail(
      `skills-harness manifest harnessCommit (${manifestCommit.slice(0, 12)}…) does not match packaging pin (${pin.commit.slice(0, 12)}…). Re-run daemon:package after harness checkout.`,
    );
  }
  const idSet = new Set(ids);
  for (const row of manifest.skills ?? []) {
    const skillId = row?.id;
    if (typeof skillId === "string" && skillId && !idSet.has(skillId)) {
      fail(`skills-harness/manifest.json lists ${skillId} but the directory is missing from the staged bundle.`);
    }
  }
  say(`Staged ${ids.length} harness skills (read-only) beside the daemon.`);
}
checkStagedHarnessSkills();
stagePushCredentials();
say("Staged. The installer scripts can package the app now.");
