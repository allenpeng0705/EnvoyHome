/**
 * Strata catalog quant pick — aligned with setup.py MODELS / fit tiers.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  pickHomeStrataQuant,
  resolveHomeStrataLaunchSpec,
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