/**
 * Strata on-disk pack discovery (CLI parse + data-dir scan).
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { existsSync } from "node:fs";
import {
  catalogIdsFromStrataModelRecord,
  isStrataModelsListPayload,
  removeStrataCatalogPackFromDisk,
  scanStrataDataDirForPacks,
  scanStrataDataDirForReadyQuant,
  STRATA_PARTIAL_PACK_MIN_BYTES,
} from "../dist/local-engine/strata-pack-discovery.js";

test("isStrataModelsListPayload rejects generic ok envelopes", () => {
  assert.equal(isStrataModelsListPayload({ ok: true }), false);
  assert.equal(
    isStrataModelsListPayload({
      scope: "local_run_configs",
      models: [],
      model_count: 0,
    }),
    true,
  );
});

test("catalogIdsFromStrataModelRecord maps coder and qwen", () => {
  const coder = catalogIdsFromStrataModelRecord({
    id: "coder/iq1_m",
    name: "Flash Next Coder",
    component_status: "present",
    missing: [],
  });
  assert.deepEqual(coder, [
    { catalogId: "qwen3.8-flash-next-coder", state: "ready" },
  ]);

  const partial = catalogIdsFromStrataModelRecord({
    id: "qwen/iq3_s",
    component_status: "present",
    missing: ["tokenizer"],
  });
  assert.equal(partial[0]?.catalogId, "qwen3.8-flash-next");
  assert.equal(partial[0]?.state, "partial");
});

test("scanStrataDataDirForPacks finds folder under models/", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-strata-scan-"));
  const qwenDir = join(root, "models", "qwen");
  await mkdir(qwenDir, { recursive: true });
  const big = Buffer.alloc(STRATA_PARTIAL_PACK_MIN_BYTES, 1);
  await writeFile(join(qwenDir, "shard.part"), big);

  const map = await scanStrataDataDirForPacks(root);
  assert.equal(map.get("qwen3.8-flash-next"), "partial");
});

test("removeStrataCatalogPackFromDisk deletes configs and model folders", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-strata-rm-"));
  const dataDir = join(root, "data");
  const installDir = join(root, "home");
  const modelsDir = join(dataDir, "models", "inkling-2-mini");
  await mkdir(modelsDir, { recursive: true });
  await mkdir(installDir, { recursive: true });
  await writeFile(join(modelsDir, "Inkling-2-Mini-SQ-10.strata"), Buffer.alloc(1024));
  await writeFile(join(installDir, "strata-inkling-2-mini-sq-10.json"), "{}");
  const out = await removeStrataCatalogPackFromDisk({
    catalogId: "inkling-2-mini",
    dataDir,
    installDir,
  });
  assert.ok(out.removedPaths.length >= 1);
  assert.ok(out.removedConfigs.length >= 1);
  assert.equal(existsSync(modelsDir), false);
});

test("scanStrataDataDirForReadyQuant maps inkling strata filename", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-strata-q-"));
  const dir = join(root, "models", "inkling-2-mini");
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "Inkling-2-Mini-SQ-10.strata"),
    Buffer.alloc(STRATA_PARTIAL_PACK_MIN_BYTES),
  );
  assert.equal(
    await scanStrataDataDirForReadyQuant(
      "inkling-2-mini",
      root,
      STRATA_PARTIAL_PACK_MIN_BYTES,
    ),
    undefined,
    "partial-sized file must not count as a complete quant",
  );
});

test("removeStrataCatalogPackFromDisk clears extra XDG strata tree", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-strata-rm-xdg-"));
  const dataDir = join(root, "data");
  const xdgStrata = join(root, "xdg", "strata");
  const installDir = join(root, "home");
  const nested = join(xdgStrata, "models", "inkling-2-mini");
  await mkdir(nested, { recursive: true });
  await mkdir(installDir, { recursive: true });
  await writeFile(join(nested, "Inkling-2-Mini-SQ-10.strata"), Buffer.alloc(1024));
  const out = await removeStrataCatalogPackFromDisk({
    catalogId: "inkling-2-mini",
    dataDir,
    installDir,
    extraDataDirs: [xdgStrata],
  });
  assert.ok(out.removedPaths.length >= 1);
  assert.equal(existsSync(nested), false);
});

test("removeStrataCatalogPackFromDisk prunes nested packs/ shards", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-strata-rm-packs-"));
  const dataDir = join(root, "data");
  const installDir = join(root, "home");
  const nested = join(dataDir, "packs", "inkling-2-mini", "mtp");
  await mkdir(nested, { recursive: true });
  await mkdir(installDir, { recursive: true });
  await writeFile(
    join(nested, "Inkling-2-Mini-SQ-10.strata.part"),
    Buffer.alloc(1024),
  );
  const out = await removeStrataCatalogPackFromDisk({
    catalogId: "inkling-2-mini",
    dataDir,
    installDir,
  });
  assert.ok(out.removedPaths.some((p) => p.includes("packs")));
  assert.equal(existsSync(join(dataDir, "packs", "inkling-2-mini")), false);
});

test("scanStrataDataDirForPacks maps inkling folder name", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-strata-ink-"));
  const dir = join(root, "models", "inkling-2-mini");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "pack.strata"), Buffer.alloc(STRATA_PARTIAL_PACK_MIN_BYTES));

  const map = await scanStrataDataDirForPacks(root);
  assert.equal(map.get("inkling-2-mini"), "partial");
});