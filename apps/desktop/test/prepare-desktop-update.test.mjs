import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "../../../..");
const version = readFileSync(join(root, "VERSION"), "utf8").trim();
const windows = `envoyhome-desktop-${version}-windows-x64-setup.exe`;

function prepare(files, args = []) {
  const dir = mkdtempSync(join(tmpdir(), "envoyhome-release-"));
  try {
    for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
    const env = { ...process.env, TAURI_UPDATER_KEY_DIR: join(dir, "no-keys") };
    for (const key of ["TAURI_SIGNING_PRIVATE_KEY", "TAURI_SIGNING_PRIVATE_KEY_PATH", "TAURI_UPDATER_KEY_PATH", "ENVOYHOME_RELEASE_TAG"]) {
      delete env[key];
    }
    const result = spawnSync(process.execPath, [join(root, "scripts/prepare-desktop-update.mjs"), "--dir", dir, ...args], {
      encoding: "utf8",
      env,
    });
    return { code: result.status, output: result.stdout + result.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function exe(product, productVersion) {
  return Buffer.concat([
    Buffer.from("MZ"),
    Buffer.from(`ProductName\0\0${product}\0\0ProductVersion\0\0${productVersion}\0`, "utf16le"),
  ]);
}

test("refuses a tag for another version", () => {
  assert.match(prepare({}, ["99-0-0"]).output, /does not match version/);
});

test("lists what a release is missing", () => {
  const { code, output } = prepare({ [windows]: exe("EnvoyHome", version) }, ["--release"]);
  assert.equal(code, 1);
  assert.ok(output.includes(`OK       ${windows}`));
  assert.match(output, /MISSING  macOS \.dmg/);
  assert.match(output, /MISSING  envoyhome-android\.apk/);
});

test("refuses installers with the wrong version, product or architecture", () => {
  assert.match(prepare({ [windows]: exe("EnvoyHome", "0.0.1") }).output, /contains version 0\.0\.1/);
  assert.match(prepare({ [windows]: exe("Other", version) }).output, /installer for Other/);
  const unknown = prepare({ [`envoyhome-desktop-${version}-windows-unknown-setup.exe`]: exe("EnvoyHome", version) });
  assert.match(unknown.output, /unsupported architecture/);
});

test("accepts Linux packages and then asks for the signing key", () => {
  const appImage = Buffer.alloc(32);
  Buffer.from("7f454c46", "hex").copy(appImage);
  appImage.writeUInt16LE(62, 18);
  const { output } = prepare({
    [`envoyhome-desktop-${version}-linux-x64.AppImage`]: appImage,
    [`envoyhome-desktop-${version}-linux-x64.deb`]: "!<arch>\ndebian-binary",
  });
  assert.match(output, /update signing key not found/);
});
