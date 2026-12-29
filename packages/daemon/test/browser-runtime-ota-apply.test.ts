import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

import { METHODS } from "@envoyhome/protocol";

import {
  ACTIVE_PACK_DIR,
  BrowserRuntimeOtaService,
  otaChecksEnabled,
  readActiveRuntime,
} from "../dist/browser-runtime-ota.js";

const COMMIT = "a".repeat(40);
const BAD_SHA = "b".repeat(64);

function sampleManifest(fileName: string, sha256: string) {
  return {
    schemaVersion: 1,
    channelId: "envoy-harness-runtime",
    runtimeApiVersion: 1,
    harnessCommit: COMMIT,
    harnessVersion: "0.4.0",
    minEnvoyHome: "0.7.0",
    artifacts: [
      {
        platform: process.platform === "darwin" ? "darwin" : process.platform,
        arch: process.arch === "x64" ? "x64" : process.arch,
        fileName,
        sha256,
        sizeBytes: 0,
      },
    ],
  };
}

async function buildPackTar(dir: string): Promise<{ tarPath: string; sha256: string }> {
  const stage = join(dir, "stage");
  await mkdir(join(stage, "dist"), { recursive: true });
  await writeFile(join(stage, "package.json"), '{"name":"@envoymesh/envoy-harness","type":"module"}\n');
  await writeFile(join(stage, "dist", "index.js"), "export const x = 1;\n");
  await writeFile(
    join(stage, "manifest.json"),
    `${JSON.stringify({ harnessCommit: COMMIT, runtimeApiVersion: 1 })}\n`,
  );
  const tarPath = join(dir, "pack.tar");
  const res = spawnSync("tar", ["-cf", tarPath, "-C", stage, "."], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(res.stderr || "tar failed");
  const data = await readFile(tarPath);
  const sha256 = createHash("sha256").update(data).digest("hex");
  return { tarPath, sha256 };
}

test("V-OASIS-OTA-9: browser runtime apply RPCs are owner-scope", () => {
  for (const method of [
    "home.getBrowserRuntimeStatus",
    "home.checkBrowserRuntimeUpdate",
    "home.applyBrowserRuntimeUpdate",
    "home.revertBrowserRuntime",
  ] as const) {
    assert.equal(METHODS[method]?.scope, "owner-scope", method);
  }
});

test("V-OASIS-OTA-8: OTA disabled skips network check", async () => {
  const prev = process.env.ENVOYHOME_RUNTIME_OTA;
  process.env.ENVOYHOME_RUNTIME_OTA = "0";
  assert.equal(otaChecksEnabled(), false);
  const state = await mkdtemp(join(tmpdir(), "eh-ota-off-"));
  const svc = new BrowserRuntimeOtaService({ stateDir: state } as import("../dist/home-paths.js").HomePaths, "0.7.4", undefined, {
    fetch: async () => {
      throw new Error("fetch should not run");
    },
  });
  const status = await svc.getStatus();
  assert.equal(status.updateAvailable, false);
  assert.equal(status.latestCommit, null);
  if (prev === undefined) delete process.env.ENVOYHOME_RUNTIME_OTA;
  else process.env.ENVOYHOME_RUNTIME_OTA = prev;
});

test("V-OASIS-OTA-3: sha256 mismatch does not activate runtime", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-ota-bad-"));
  const { tarPath } = await buildPackTar(root);
  const fileName = "pack.tar";
  const manifest = sampleManifest(fileName, BAD_SHA);
  const svc = new BrowserRuntimeOtaService({ stateDir: root } as import("../dist/home-paths.js").HomePaths, "0.7.4", undefined, {
    probe: async () => ({ status: "ready", installHint: "" }),
    fetch: async (url) => {
      const u = String(url);
      if (u.includes("manifest")) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (u.includes(fileName)) {
        const body = await readFile(tarPath);
        return new Response(body, { status: 200 });
      }
      return new Response("", { status: 404 });
    },
  });
  await assert.rejects(() => svc.applyUpdate(), /sha256 mismatch/);
  assert.equal(readActiveRuntime(root), null);
});

test("V-OASIS-OTA-6: apply activates stable pack when verify + probe pass", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-ota-ok-"));
  const bundle = join(root, "bundle");
  await mkdir(bundle, { recursive: true });
  const { tarPath, sha256 } = await buildPackTar(root);
  const fileName = "pack.tar";
  const manifest = sampleManifest(fileName, sha256);
  manifest.artifacts[0]!.sizeBytes = (await readFile(tarPath)).length;
  const svc = new BrowserRuntimeOtaService({ stateDir: root } as import("../dist/home-paths.js").HomePaths, "0.7.4", bundle, {
    probe: async () => ({ status: "ready", installHint: "" }),
    fetch: async (url) => {
      const u = String(url);
      if (u.includes("manifest")) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (u.includes(fileName)) {
        return new Response(await readFile(tarPath), { status: 200 });
      }
      return new Response("", { status: 404 });
    },
  });
  const applied = await svc.applyUpdate();
  assert.equal(applied.harnessCommit, COMMIT);
  const active = readActiveRuntime(root);
  assert.ok(active);
  assert.equal(active.harnessCommit, COMMIT);
  assert.ok(existsSync(join(root, "browser-runtime", ACTIVE_PACK_DIR, "package.json")));
  assert.ok(
    existsSync(join(bundle, "node_modules", "@envoymesh", "envoy-harness", "dist", "index.js")),
  );
});

test("V-OASIS-OTA-7: revert clears active overlay", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-ota-rev-"));
  const pack = join(root, "browser-runtime", ACTIVE_PACK_DIR);
  await mkdir(pack, { recursive: true });
  await writeFile(join(pack, "package.json"), "{}\n");
  await writeFile(
    join(root, "browser-runtime", "active.json"),
    `${JSON.stringify({
      harnessCommit: COMMIT,
      runtimeApiVersion: 1,
      appliedAt: new Date().toISOString(),
      packRoot: pack,
    })}\n`,
  );
  const svc = new BrowserRuntimeOtaService({ stateDir: root } as import("../dist/home-paths.js").HomePaths, "0.7.4", undefined);
  const reverted = await svc.revert();
  assert.equal(reverted.ok, true);
  assert.equal(readActiveRuntime(root), null);
  assert.equal(existsSync(pack), false);
});