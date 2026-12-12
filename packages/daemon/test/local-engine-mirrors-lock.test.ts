/**
 * Mesh-parity: CN mirrors + ModelScope, engine lock, forceCpu argv.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HOME_LOCAL_CURATED_MODELS } from "../dist/local-engine/catalog.js";
import {
  acquireHomeEngineLock,
  releaseHomeEngineLock,
  readHomeEngineLock,
} from "../dist/local-engine/engine-lock.js";
import {
  resolveHomeLocalDownloadRegion,
  resolveHomeLocalModelDownloadUrls,
  resolveHomeLocalRuntimeDownloadUrls,
} from "../dist/local-engine/mirrors.js";
import { buildHomeLlamaServerArgs } from "../dist/local-engine/server-args.js";

test("CN curated downloads prefer ModelScope then hf-mirror", () => {
  const entry = HOME_LOCAL_CURATED_MODELS.find((m) => m.id === "qwen3.5-0.8b-q4_k_m");
  assert.ok(entry?.modelScopeUrl);
  const urls = resolveHomeLocalModelDownloadUrls(entry!, "cn");
  assert.match(urls[0]!, /modelscope\.cn/);
  assert.ok(urls.some((u) => u.includes("hf-mirror.com")));
  assert.ok(urls.some((u) => u.includes("huggingface.co")));
});

test("CN runtime downloads prefer GitHub proxies", () => {
  const github =
    "https://github.com/ggml-org/llama.cpp/releases/download/b10331/llama-b10331-bin-macos-arm64.tar.gz";
  const urls = resolveHomeLocalRuntimeDownloadUrls(github, {
    region: "cn",
    env: {},
  });
  assert.match(urls[0]!, /ghfast\.top|ghproxy/);
  assert.ok(urls.includes(github));
  assert.equal(resolveHomeLocalDownloadRegion({ preference: "cn", env: {} }), "cn");
});

test("forceCpu adds -ngl 0 and -dev none", () => {
  const args = buildHomeLlamaServerArgs({
    modelPath: "/tmp/m.gguf",
    modelAlias: "m",
    port: 18792,
    gpuOffload: true,
    forceCpu: true,
  });
  assert.equal(args[args.indexOf("-ngl") + 1], "0");
  assert.ok(args.includes("-dev"));
  assert.equal(args[args.indexOf("-dev") + 1], "none");
});

test("engine-chat.lock: second acquire reports holder", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-elock-"));
  try {
    const first = await acquireHomeEngineLock(root, {
      pid: process.pid,
      app: "EnvoyHome",
      port: 18792,
      modelId: "a",
    });
    assert.equal(first.acquired, true);
    const second = await acquireHomeEngineLock(root, {
      pid: process.pid + 99999,
      app: "Other",
      port: 18792,
    });
    assert.equal(second.acquired, false);
    if (!second.acquired) {
      assert.equal(second.holder?.pid, process.pid);
    }
    assert.ok(readHomeEngineLock(root));
    assert.equal(await releaseHomeEngineLock(root, process.pid), true);
    assert.equal(readHomeEngineLock(root), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
