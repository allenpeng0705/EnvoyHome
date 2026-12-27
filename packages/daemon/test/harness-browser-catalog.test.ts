import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTurnToolCatalog } from "../dist/turn-tool-catalog.js";
import {
  harnessBrowserCatalogDefs,
  harnessBrowserWireToolNames,
  isHarnessBrowserPackEnabled,
} from "../dist/home-harness-browser-tools.js";
import { stubHaReadyChannels, stubSkills } from "./helpers/turn-catalog-stubs.mjs";

test("harness browser catalog includes oasis_native", () => {
  const defs = harnessBrowserCatalogDefs();
  assert.ok(defs.some((d) => d.name === "oasis_native"));
  assert.ok(defs.find((d) => d.name === "oasis_native")!.description.length > 20);
});

test("ENVOYHOME_HARNESS_BROWSER_PACK=0 hides harness wire names", () => {
  const prev = process.env.ENVOYHOME_HARNESS_BROWSER_PACK;
  process.env.ENVOYHOME_HARNESS_BROWSER_PACK = "0";
  try {
    assert.equal(isHarnessBrowserPackEnabled(), false);
    assert.deepEqual(harnessBrowserWireToolNames(), []);
  } finally {
    if (prev === undefined) delete process.env.ENVOYHOME_HARNESS_BROWSER_PACK;
    else process.env.ENVOYHOME_HARNESS_BROWSER_PACK = prev;
  }
});

test("buildTurnToolCatalog adds harness pack when enabled", async () => {
  const catalog = await buildTurnToolCatalog({
    sessionPurpose: "general",
    homeSurface: true,
    schedulesSurface: false,
    homeActuationNative: false,
    localSqlReady: false,
    harnessBrowserPack: true,
    listWorkflowToolsInput: {
      skills: stubSkills(),
      channels: stubHaReadyChannels(),
      forAccountId: "alice",
      browserControl: {
        getPublicConfig: async () => ({
          enabled: true,
          oasisRuntime: "ready",
        }),
      },
    },
  });
  assert.ok(catalog.registryNames.includes("oasis_native"));
  assert.ok(catalog.registryNames.includes("browser_navigate"));
  const browserDef = catalog.defs.find((d) => d.name === "browser");
  assert.ok(browserDef);
  assert.match(browserDef!.description, /form cards|propose_form/i);
});