/**
 * Simulates a desktop upgrade from bumping VERSION to an installed app fetching
 * the update, in a throwaway copy of the repo with a fake GitHub and a test key.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const REPO = "allenpeng0705/EnvoyHome";
const PREFIX = "envoyhome";
const APP = "apps/desktop";
const CONF = `${APP}/src-tauri/tauri.conf.json`;
const windowsName = (version) => `${PREFIX}-desktop-${version}-windows-x64-setup.exe`;
const APK = `${PREFIX}-android.apk`;

const cliHome = ["", APP].find((dir) => existsSync(join(repoRoot, dir, "node_modules/@tauri-apps/cli/tauri.js")));
const mac = process.platform === "darwin";
const cpu = process.arch === "arm64" ? "aarch64" : "x86_64";


let work = "";
let sandbox = "";
let release = "";
let github = "";
let conf;
let installed = "";
let next = "";
let env = {};
let server;
let origin = "";

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const releases = () => readJson(join(github, "releases.json"));

function copy(path) {
  mkdirSync(dirname(join(sandbox, path)), { recursive: true });
  copyFileSync(join(repoRoot, path), join(sandbox, path));
}

function run(cmd, args, extra = {}) {
  const result = spawnSync(cmd, args, { cwd: sandbox, env: { ...env, ...extra }, encoding: "utf8" });
  return { code: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

function must(cmd, args) {
  const result = run(cmd, args);
  assert.equal(result.code, 0, result.output);
  return result.output;
}

function windowsInstaller(version) {
  return Buffer.concat([
    Buffer.from("MZ"),
    Buffer.from(`ProductName\0\0${conf.productName}\0\0ProductVersion\0\0${version}\0`, "utf16le"),
  ]);
}

function appImage() {
  const image = Buffer.alloc(64);
  Buffer.from("7f454c46", "hex").copy(image);
  image.writeUInt16LE(cpu === "aarch64" ? 183 : 62, 18);
  return image;
}

function macInstaller(version, target) {
  const source = join(work, `dmg-${version}`);
  const contents = join(source, `${conf.productName}.app/Contents`);
  mkdirSync(join(contents, "MacOS"), { recursive: true });
  writeFileSync(
    join(contents, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleIdentifier</key><string>${conf.identifier}</string>
<key>CFBundleExecutable</key><string>app</string>
</dict></plist>
`,
  );
  // Just the Mach-O header, which is all `lipo -archs` reads.
  const header = Buffer.alloc(32);
  header.writeUInt32LE(0xfeedfacf, 0);
  header.writeUInt32LE(cpu === "aarch64" ? 0x0100000c : 0x01000007, 4);
  header.writeUInt32LE(2, 12);
  writeFileSync(join(contents, "MacOS/app"), header, { mode: 0o755 });
  must("hdiutil", ["makehybrid", "-quiet", "-hfs", "-o", target, source]);
}

function makeKey(dir) {
  const key = join(dir, `${PREFIX}.key`);
  mkdirSync(dir, { recursive: true });
  must(process.execPath, [join(sandbox, cliHome, "node_modules/@tauri-apps/cli/tauri.js"), "signer", "generate", "--ci", "-p", "test", "-w", key]);
  writeFileSync(`${key}.password`, "test");
  return readFileSync(`${key}.pub`, "utf8").trim();
}

function installFakeGh() {
  const bin = join(work, "bin");
  mkdirSync(bin);
  writeJson(join(github, "releases.json"), {});
  writeFileSync(
    join(bin, "gh"),
    `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const root = ${JSON.stringify(github)};
const state = path.join(root, "releases.json");
const all = JSON.parse(fs.readFileSync(state, "utf8"));
const [, action, tag, , repo, ...rest] = process.argv.slice(2);
if (repo !== ${JSON.stringify(REPO)}) { console.error("wrong repo " + repo); process.exit(2); }
if (action === "view") {
  if (!all[tag]) { console.error("release not found"); process.exit(1); }
  console.log(JSON.stringify({ isDraft: all[tag].isDraft, isPrerelease: all[tag].isPrerelease }));
} else if (action === "create") {
  all[tag] = { tag, title: rest[rest.indexOf("--title") + 1], notes: rest[rest.indexOf("--notes") + 1], isDraft: rest.includes("--draft"), isPrerelease: false, uploaded: [] };
  fs.mkdirSync(path.join(root, tag));
} else if (action === "upload") {
  for (const file of rest.filter((arg) => arg !== "--clobber")) {
    fs.copyFileSync(file, path.join(root, tag, path.basename(file)));
    all[tag].uploaded.push(path.basename(file));
  }
} else { console.error("unexpected " + action); process.exit(2); }
fs.writeFileSync(state, JSON.stringify(all));
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  return bin;
}

function publish(tag) {
  const all = releases();
  all[tag].isDraft = false;
  writeJson(join(github, "releases.json"), all);
}

/** Serves published fake releases at GitHub's download paths. */
function serveGitHub() {
  server = createServer((req, res) => {
    const path = decodeURIComponent(req.url ?? "");
    const all = releases();
    const latest = Object.values(all).filter((r) => !r.isDraft && !r.isPrerelease).at(-1);
    const prefix = `/${REPO}/releases/`;
    let match = path.startsWith(prefix) ? path.slice(prefix.length).split("/") : [];
    if (match[0] === "latest") match = latest ? [match[1], latest.tag, ...match.slice(2)] : [];
    const [kind, tag, file] = match;
    const asset = kind === "download" && all[tag] && !all[tag].isDraft && file ? join(github, tag, basename(file)) : "";
    if (!asset || !existsSync(asset)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200).end(readFileSync(asset));
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => {
      origin = `http://127.0.0.1:${server.address().port}`;
      resolve();
    }),
  );
}

async function download(url) {
  assert.equal(url.startsWith("https://github.com/"), true);
  const response = await fetch(url.replace("https://github.com", origin));
  return response.ok ? Buffer.from(await response.arrayBuffer()) : null;
}

/** Minisign check as the Tauri updater does it. */
function signedBy(pubkey, signature, data) {
  const lines = (value) => Buffer.from(value, "base64").toString("utf8").split("\n");
  const publicBytes = Buffer.from(lines(pubkey)[1], "base64");
  const [, body, comment, global] = lines(signature);
  const sigBytes = Buffer.from(body, "base64");
  if (!sigBytes.subarray(2, 10).equals(publicBytes.subarray(2, 10))) return false;
  const key = createPublicKey({
    key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), publicBytes.subarray(10, 42)]),
    format: "der",
    type: "spki",
  });
  const signatureBytes = sigBytes.subarray(10, 74);
  const message = sigBytes.toString("ascii", 0, 2) === "ED" ? createHash("blake2b512").update(data).digest() : data;
  const trusted = Buffer.from(comment.replace("trusted comment: ", ""));
  return verify(null, message, key, signatureBytes) && verify(null, Buffer.concat([signatureBytes, trusted]), key, Buffer.from(global, "base64"));
}

const newer = (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0;

/** What an installed app does when it checks for and downloads an update. */
async function checkForUpdate(version, platform) {
  const { endpoints, pubkey } = conf.plugins.updater;
  const body = await download(endpoints[0]);
  if (!body) return null;
  const manifest = JSON.parse(body.toString("utf8"));
  const entry = manifest.platforms[platform];
  if (!entry || !newer(manifest.version, version)) return null;
  const bytes = await download(entry.url);
  if (!bytes) throw new Error(`missing ${entry.url}`);
  if (!signedBy(pubkey, entry.signature, bytes)) throw new Error("bad signature");
  return { version: manifest.version, notes: manifest.notes, file: basename(entry.url), bytes };
}

describe("desktop upgrade workflow", { skip: process.platform === "win32" || cliHome === undefined }, () => {
  const releaseSh = (...args) =>
    run("bash", [join(sandbox, "scripts/release.sh"), ...(mac ? [] : ["--allow-missing"]), ...args]);

  before(async () => {
    work = realpathSync(mkdtempSync(join(tmpdir(), `${PREFIX}-upgrade-`)));
    sandbox = join(work, "repo");
    release = join(sandbox, "release");
    github = join(work, "github");
    mkdirSync(release, { recursive: true });
    mkdirSync(github);

    env = { ...process.env, HOME: work, TAURI_UPDATER_KEY_DIR: join(work, "keys") };
    for (const key of Object.keys(env)) {
      if (key.startsWith("TAURI_SIGNING_") || ["TAURI_UPDATER_KEY_PATH", "OUT_DIR", "ENVOYHOME_RELEASE_TAG", "npm_command"].includes(key)) {
        delete env[key];
      }
    }

    for (const path of [
      "VERSION",
      "package.json",
      "scripts/release.sh",
      "scripts/prepare-desktop-update.mjs",
      "scripts/sync-desktop-version.mjs",
      `${APP}/package.json`,
      `${APP}/src-tauri/Cargo.toml`,
      `${APP}/src-tauri/Cargo.lock`,
      `${APP}/src-tauri/tauri.conf.json`,
      `${APP}/src-tauri/tauri.conf.bundle.json`,
      `${APP}/src-tauri/tauri.conf.unsigned-build.json`,
      "packages/daemon/src/product-version.ts",
    ]) {
      copy(path);
    }
    mkdirSync(join(sandbox, cliHome), { recursive: true });
    symlinkSync(join(repoRoot, cliHome, "node_modules"), join(sandbox, cliHome, "node_modules"), "dir");

    const pubkey = makeKey(join(work, "keys"));
    for (const name of readdirSync(join(sandbox, APP, "src-tauri")).filter((n) => n.startsWith("tauri.conf"))) {
      const file = join(sandbox, APP, "src-tauri", name);
      const value = readJson(file);
      if (value.plugins?.updater) value.plugins.updater.pubkey = pubkey;
      writeJson(file, value);
    }
    env.PATH = `${installFakeGh()}:${dirname(process.execPath)}:${process.env.PATH}`;
    conf = readJson(join(sandbox, CONF));
    installed = conf.version;
    const parts = installed.split(".").map(Number);
    parts[2] += 1;
    next = parts.join(".");
    await serveGitHub();

    // 1. Bump the version.
    must(process.execPath, ["scripts/sync-desktop-version.mjs", next]);

    // 2. Collect installers, leaving an old one in the folder.
    writeFileSync(join(release, windowsName(installed)), windowsInstaller(installed));
    writeFileSync(join(release, windowsName(next)), windowsInstaller(next));
    writeFileSync(join(release, APK), Buffer.from("PK\u0003\u0004apk"));
    if (mac) macInstaller(next, join(release, `${PREFIX}-desktop-${next}-macos-${process.arch}.dmg`));
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (work) rmSync(work, { recursive: true, force: true });
  });

  it("prepares, uploads and serves the next version to an older app", async () => {
    const tag = next;
    const prepared = releaseSh("--notes", "Faster startup");
    assert.equal(prepared.code, 0, prepared.output);
    assert.ok(prepared.output.includes("Ignoring 1 file(s) from other versions."), prepared.output);
    assert.ok(prepared.output.includes(`Upload these files to the GitHub Release tagged ${tag}:`), prepared.output);

    const manifest = readJson(join(release, "latest.json"));
    assert.equal(manifest.version, next);
    assert.equal(manifest.notes, "Faster startup");
    assert.equal(Number.isNaN(Date.parse(manifest.pub_date)), false);
    const expected = [windowsName(next), APK, "latest.json"];
    assert.deepEqual(Object.keys(manifest.platforms).sort(), mac ? [`darwin-${cpu}`, "windows-x86_64"] : ["windows-x86_64"]);
    if (mac) {
      const base = `${PREFIX}-desktop-${next}-macos-${process.arch}`;
      expected.push(`${base}.dmg`, `${base}.app.tar.gz`);
    }
    for (const file of expected) assert.ok(prepared.output.includes(join(release, file)), prepared.output);

    const uploaded = releaseSh("--upload");
    assert.equal(uploaded.code, 0, uploaded.output);
    assert.ok(uploaded.output.includes(`Publish Release ${tag} and mark it Latest`), uploaded.output);
    const draft = releases()[tag];
    assert.equal(draft.title, `EnvoyHome-${next}`);
    assert.equal(draft.notes, "Faster startup");
    assert.equal(draft.isDraft, true);
    assert.deepEqual([...draft.uploaded].sort(), [...expected].sort());
    assert.equal(draft.uploaded.at(-1), "latest.json");

    // A draft is not offered to installed apps.
    assert.equal(await checkForUpdate(installed, "windows-x86_64"), null);
    publish(tag);

    const windows = await checkForUpdate(installed, "windows-x86_64");
    assert.equal(windows.version, next);
    assert.equal(windows.notes, "Faster startup");
    assert.equal(windows.file, windowsName(next));
    assert.equal(windows.bytes.equals(windowsInstaller(next)), true);
    assert.equal(await checkForUpdate(next, "windows-x86_64"), null);

    if (mac) {
      const update = await checkForUpdate(installed, `darwin-${cpu}`);
      assert.match(update?.file ?? "", /\.app\.tar\.gz$/);
      const unpacked = join(work, "unpacked");
      mkdirSync(unpacked);
      writeFileSync(join(unpacked, "update.tar.gz"), update.bytes);
      must("tar", ["-xzf", join(unpacked, "update.tar.gz"), "-C", unpacked]);
      const contents = join(unpacked, `${conf.productName}.app/Contents`);
      assert.equal(must("plutil", ["-extract", "CFBundleShortVersionString", "raw", join(contents, "Info.plist")]).trim(), next);
      assert.equal(existsSync(join(contents, "MacOS/app")), true);
    }

    // A changed download is rejected.
    const asset = join(github, tag, windowsName(next));
    writeFileSync(asset, Buffer.concat([readFileSync(asset), Buffer.from("x")]));
    await assert.rejects(checkForUpdate(installed, "windows-x86_64"), /bad signature/);

    // Uploading again replaces the published files.
    const again = releaseSh("--upload");
    assert.equal(again.code, 0, again.output);
    assert.ok(again.output.includes("is already published"), again.output);
    assert.equal(releases()[next].isDraft, false);
    assert.notEqual(await checkForUpdate(installed, "windows-x86_64"), null);

    // Optional Linux packages are offered to each kind of install.
    const appImageName = `${PREFIX}-desktop-${next}-linux-${process.arch}.AppImage`;
    const debName = `${PREFIX}-desktop-${next}-linux-${process.arch}.deb`;
    writeFileSync(join(release, appImageName), appImage());
    writeFileSync(join(release, debName), "!<arch>\ndebian-binary");
    const result = releaseSh("--upload");
    assert.equal(result.code, 0, result.output);
    assert.equal((await checkForUpdate(installed, `linux-${cpu}`))?.file, appImageName);
    assert.equal((await checkForUpdate(installed, `linux-${cpu}-deb`))?.file, debName);
  });

  it("refuses another signing key and leaves no stale latest.json", () => {
    const other = join(work, "other-keys");
    makeKey(other);
    const dir = join(work, "copy");
    cpSync(release, dir, { recursive: true });
    const result = run(process.execPath, ["scripts/prepare-desktop-update.mjs", "--release", "--allow-missing", "--dir", dir], {
      TAURI_UPDATER_KEY_DIR: other,
    });
    assert.equal(result.code, 1);
    assert.ok(result.output.includes("does not match plugins.updater.pubkey"), result.output);
    assert.equal(existsSync(join(dir, "latest.json")), false);
  });
});

describe("desktop update settings", () => {
  it("checks the same GitHub repo the release script uploads to", () => {
    const real = readJson(join(repoRoot, CONF));
    assert.deepEqual(real.plugins.updater.endpoints, [`https://github.com/${REPO}/releases/latest/download/latest.json`]);
    assert.ok(readFileSync(join(repoRoot, "scripts/prepare-desktop-update.mjs"), "utf8").includes(`const REPO = "${REPO}";`), readFileSync(join(repoRoot, "scripts/prepare-desktop-update.mjs"), "utf8"));
    const key = Buffer.from(real.plugins.updater.pubkey, "base64").toString("utf8").split("\n")[1];
    assert.equal(Buffer.from(key, "base64").length, 42);
  });
});
