import assert from "node:assert/strict";
import test from "node:test";
import type { TurnContext } from "@envoyhome/harness-host";
import { computeHomeActuationNative } from "../dist/home-intent.js";
import {
  SMART_HOME_ACTUATION_TOOLS,
  SMART_HOME_READ_TOOLS,
  TURN_CATALOG_MCP_WIRE_CAP,
  assertCatalogFenceParity,
  buildTurnToolCatalog,
  fenceParseOptsForTurn,
  fenceWouldAcceptTool,
} from "../dist/turn-tool-catalog.js";
import {
  stubHaReadyChannels,
  stubChannelsHaOff,
  stubSkills,
} from "./helpers/turn-catalog-stubs.mjs";

test("V-HA-25: computeHomeActuationNative gates actuation wire", () => {
  const base = { homeSurface: true, toolLoop: false, plannedTools: undefined };
  assert.equal(
    computeHomeActuationNative({ ...base, sessionPurpose: "home" }),
    true,
  );
  assert.equal(
    computeHomeActuationNative({ ...base, sessionPurpose: "general" }),
    false,
  );
  assert.equal(
    computeHomeActuationNative({ ...base, sessionPurpose: "general", toolLoop: true }),
    true,
  );
  assert.equal(
    computeHomeActuationNative({
      ...base,
      sessionPurpose: "general",
      plannedTools: [{ tool: "ha_get_state" }],
    }),
    false,
  );
  assert.equal(
    computeHomeActuationNative({
      ...base,
      sessionPurpose: "general",
      plannedTools: [{ tool: "ha_call_service" }],
    }),
    true,
  );
  assert.equal(
    computeHomeActuationNative({
      sessionPurpose: "home",
      homeSurface: false,
      toolLoop: true,
    }),
    false,
  );
});

test("V-P2-AGENT-10: buildTurnToolCatalog read without actuation on general home", async () => {
  const catalog = await buildTurnToolCatalog({
    sessionPurpose: "general",
    homeSurface: true,
    schedulesSurface: false,
    homeActuationNative: false,
    localSqlReady: false,
    listWorkflowToolsInput: {
      skills: stubSkills(),
      channels: stubHaReadyChannels(),
    },
  });
  const names = new Set(catalog.registryNames);
  for (const r of SMART_HOME_READ_TOOLS) {
    assert.ok(names.has(r), `expected read tool ${r}`);
  }
  for (const a of SMART_HOME_ACTUATION_TOOLS) {
    assert.equal(names.has(a), false, `actuation ${a} should be omitted`);
  }
  const haCall = catalog.defs.find((d) => d.name === "ha_call_service");
  assert.equal(haCall, undefined);
  const readDef = catalog.defs.find((d) => d.name === "ha_get_state");
  assert.ok(readDef?.description && readDef.description.length > 20);
  assert.equal(catalog.registryNames.includes("task"), false);
  assert.equal(
    catalog.registryNames.includes("exec"),
    false,
    "exec is workflow-only — not on parent chat wire",
  );
  assert.equal(catalog.registryNames.includes("http_fetch"), false);
});

test("V-P2-AGENT-10: actuation tools on home purpose", async () => {
  const catalog = await buildTurnToolCatalog({
    sessionPurpose: "home",
    homeSurface: true,
    schedulesSurface: false,
    homeActuationNative: true,
    localSqlReady: false,
    listWorkflowToolsInput: {
      skills: stubSkills(),
      channels: stubHaReadyChannels(),
    },
  });
  const names = new Set(catalog.registryNames);
  assert.ok(names.has("ha_call_service"));
  assert.ok(names.has("mqtt_publish"));
});

test("schedules surface: schedule only", async () => {
  const catalog = await buildTurnToolCatalog({
    sessionPurpose: "schedules",
    homeSurface: false,
    schedulesSurface: true,
    homeActuationNative: false,
    localSqlReady: false,
    listWorkflowToolsInput: {
      skills: stubSkills(),
      channels: stubChannelsHaOff(),
    },
  });
  assert.deepEqual(catalog.registryNames, ["schedule"]);
});

test("V-P2-AGENT-10: omit unavailable HA when channels not ready", async () => {
  const catalog = await buildTurnToolCatalog({
    sessionPurpose: "home",
    homeSurface: true,
    schedulesSurface: false,
    homeActuationNative: true,
    localSqlReady: false,
    listWorkflowToolsInput: {
      skills: stubSkills(),
      channels: stubChannelsHaOff(),
    },
  });
  const names = new Set(catalog.registryNames);
  for (const t of [...SMART_HOME_READ_TOOLS, ...SMART_HOME_ACTUATION_TOOLS]) {
    assert.equal(names.has(t), false, `${t} should be absent when HA unavailable`);
  }
});

test("V-P2-AGENT-10: no suggest_follow_ups or skill: on native wire", async () => {
  const skills = {
    listSkills: async () => [
      {
        id: "demo",
        name: "Demo",
        enabled: true,
        verified: true,
      },
    ],
    listForAccount: async () => [],
  } as unknown as ReturnType<typeof stubSkills>;
  const catalog = await buildTurnToolCatalog({
    sessionPurpose: "general",
    homeSurface: false,
    schedulesSurface: false,
    homeActuationNative: false,
    localSqlReady: false,
    listWorkflowToolsInput: { skills, channels: stubChannelsHaOff() },
  });
  assert.ok(!catalog.registryNames.includes("suggest_follow_ups"));
  assert.ok(!catalog.registryNames.some((n) => n.startsWith("skill:")));
});

test("V-P2-AGENT-10: MCP wire capped and filtered by ready set", async () => {
  const ready = new Set(
    Array.from({ length: TURN_CATALOG_MCP_WIRE_CAP + 5 }, (_, i) => `mcp__srv__t${i}`),
  );
  const catalog = await buildTurnToolCatalog({
    sessionPurpose: "general",
    homeSurface: false,
    schedulesSurface: false,
    homeActuationNative: false,
    localSqlReady: false,
    listWorkflowToolsInput: {
      skills: stubSkills(),
      channels: stubChannelsHaOff(),
      mcpHub: {
        listMcpTools: async () =>
          [...ready].map((name) => ({
            name,
            mcpName: name,
            description: "test tool",
          })),
        getServerLabel: () => "srv",
      },
    },
    readyMcpNames: ready,
  });
  const mcpOnWire = catalog.registryNames.filter((n) => n.startsWith("mcp__"));
  assert.equal(mcpOnWire.length, TURN_CATALOG_MCP_WIRE_CAP);
  assert.ok(catalog.registryNames.includes("read_file"));
});

test("V-P2-AGENT-10: agent-first ordering — smarthome after sandbox core", async () => {
  const catalog = await buildTurnToolCatalog({
    sessionPurpose: "home",
    homeSurface: true,
    schedulesSurface: false,
    homeActuationNative: true,
    localSqlReady: false,
    listWorkflowToolsInput: {
      skills: stubSkills(),
      channels: stubHaReadyChannels(),
    },
  });
  const readIdx = catalog.registryNames.indexOf("read_file");
  const haIdx = catalog.registryNames.indexOf("ha_get_state");
  assert.ok(readIdx >= 0 && haIdx >= 0);
  assert.ok(readIdx < haIdx);
});

test("V-P2-AGENT-10: fence/native parity for general home read-only turn", () => {
  const ctx = {
    policy_snapshot: {
      origin: "attended",
      tool_policy: "standard",
      model_mode: "local",
      homeSurface: true,
      homeActuationNative: false,
    },
  } as TurnContext;
  const fenceOpts = fenceParseOptsForTurn({ ctx, allowExec: true, allowHttpFetch: true });
  assert.equal(fenceWouldAcceptTool("ha_get_state", fenceOpts), true);
  assert.equal(fenceWouldAcceptTool("ha_call_service", fenceOpts), false);
});

test("V-HA-25: catalog fence parity (read-only home surface)", async () => {
  const ctx = {
    policy_snapshot: {
      origin: "attended",
      tool_policy: "standard",
      model_mode: "local",
      homeSurface: true,
      homeActuationNative: false,
    },
  } as TurnContext;
  const catalog = await buildTurnToolCatalog({
    sessionPurpose: "general",
    homeSurface: true,
    schedulesSurface: false,
    homeActuationNative: false,
    localSqlReady: false,
    listWorkflowToolsInput: {
      skills: stubSkills(),
      channels: stubHaReadyChannels(),
    },
  });
  assertCatalogFenceParity(
    catalog,
    fenceParseOptsForTurn({ ctx, allowExec: true, allowHttpFetch: true }),
  );
});

test("V-P2-AGENT-10: runTurn may include task when requested", async () => {
  const catalog = await buildTurnToolCatalog({
    sessionPurpose: "general",
    homeSurface: false,
    schedulesSurface: false,
    homeActuationNative: false,
    localSqlReady: false,
    includeTaskForRunTurn: true,
    listWorkflowToolsInput: {
      skills: stubSkills(),
      channels: stubChannelsHaOff(),
    },
  });
  assert.ok(catalog.defs.some((d) => d.name === "task"));
  assert.ok(!catalog.registryNames.includes("task"));
});

test("parentToolNamesForSurface read-only when homeActuationNative false", async () => {
  const { parentToolNamesForSurface } = await import("../dist/home-agent-turn.js");
  const names = parentToolNamesForSurface({
    homeSurface: true,
    schedulesSurface: false,
    homeActuationNative: false,
  });
  assert.ok(names.includes("ha_get_state"));
  assert.ok(!names.includes("ha_call_service"));
});