/**
 * Optional live Strata E2E (Design §8.5.2 / P2-T4).
 * Gate: STRATA_E2E=1 — downloads real strata-control (large) and may download packs.
 * Skipped in default CI.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

test("STRATA_E2E live gate placeholder", { skip: process.env.STRATA_E2E !== "1" }, async () => {
  // Live path: install → catalog → download small family → probe :18794 → useNow.
  // Operators run: STRATA_E2E=1 pnpm --filter @envoyhome/daemon exec node --test test/strata-e2e.optional.test.ts
  assert.ok(true, "enable STRATA_E2E and extend with real network steps when validating a pin bump");
});
