/**
 * Strata catalog quant pick — aligned with setup.py MODELS / fit tiers.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  pickHomeStrataQuant,
  pickInstalledStrataLaunchQuant,
  resolveHomeStrataLaunchSpec,
  strataLaunchQuantFromInstalledModelId,
} from "../dist/local-engine/strata-catalog-pick.js";
import { getHomeStrataCatalogFamily } from "../dist/local-engine/strata-catalog.js";

const GB = 1024 * 1024 * 1024;

test("pickHomeStrataQuant: Coder is always IQ1_M", () => {
  const q = pickHomeStrataQuant("qwen3.8-flash-next-coder", {
    effectiveMemoryBytes: 128 * GB,
  });
  assert.equal(q?.model, "IQ1_M");
});

test("pickHomeStrataQuant: qwen tier steps IQ2_XS → IQ3_XXS → IQ3_S", () => {
  assert.equal(
    pickHomeStrataQuant("qwen3.8-flash-next", { effectiveMemoryBytes: 50 * GB })
      ?.model,
    "IQ2_XS",
  );
  assert.equal(
    pickHomeStrataQuant("qwen3.8-flash-next", { effectiveMemoryBytes: 61 * GB })
      ?.model,
    "IQ3_XXS",
  );
  assert.equal(
    pickHomeStrataQuant("qwen3.8-flash-next", { effectiveMemoryBytes: 70 * GB })
      ?.model,
    "IQ3_S",
  );
});

test("resolveHomeStrataLaunchSpec uses CLI family ids", () => {
  const base = getHomeStrataCatalogFamily("qwen3.8-flash-next-coder")!;
  const spec = resolveHomeStrataLaunchSpec(
    base.id,
    base.family,
    { effectiveMemoryBytes: 64 * GB },
  );
  assert.ok(spec);
  assert.equal(spec!.family, "coder");
  assert.equal(spec!.model, "IQ1_M");
});

test("strataLaunchQuantFromInstalledModelId: suffix match only, maps SQv2-20", () => {
  assert.equal(
    strataLaunchQuantFromInstalledModelId(
      "inkling-2-mini",
      "inkling-2-mini-sq-10",
    ),
    "SQ-10",
  );
  assert.equal(
    strataLaunchQuantFromInstalledModelId(
      "inkling-2-mini",
      "Inkling-2-Mini-SQv2-20.strata",
    ),
    "SQ-20",
  );
  assert.equal(
    strataLaunchQuantFromInstalledModelId("qwen3.8-flash-next", "qwen3.8-flash-next-iq2_xs"),
    "IQ2_XS",
  );
  assert.equal(
    strataLaunchQuantFromInstalledModelId("qwen3.8-flash-next", "unrelated-model"),
    undefined,
  );
});

test("pickInstalledStrataLaunchQuant: prefers highest ready inkling tier", () => {
  assert.equal(
    pickInstalledStrataLaunchQuant("inkling-2-mini", [
      { id: "inkling-2-mini-sq-10", ready: true },
    ]),
    "SQ-10",
  );
  assert.equal(
    pickInstalledStrataLaunchQuant("inkling-2-mini", [
      { id: "inkling-2-mini-sq-10", ready: true },
      { id: "inkling-2-mini-sq-15", ready: true },
    ]),
    "SQ-15",
  );
  assert.equal(
    pickInstalledStrataLaunchQuant("inkling-2-mini", [
      { id: "inkling-2-mini-sq-10", ready: false },
    ]),
    undefined,
  );
});

test("pickHomeStrataQuant: inkling steps SQ builds", () => {
  assert.equal(
    pickHomeStrataQuant("inkling-2-mini", { effectiveMemoryBytes: 13 * GB })
      ?.model,
    "SQ-10",
  );
  assert.equal(
    pickHomeStrataQuant("inkling-2-mini", { effectiveMemoryBytes: 18 * GB })
      ?.model,
    "SQ-15",
  );
  assert.equal(
    pickHomeStrataQuant("inkling-2-mini", { effectiveMemoryBytes: 24 * GB })
      ?.model,
    "SQ-20",
  );
});