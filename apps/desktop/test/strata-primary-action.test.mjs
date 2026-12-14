import test from "node:test";
import assert from "node:assert/strict";
import {
  isLocalChatEngineProvider,
  mergeStrataStatusForActions,
  strataPrimaryAction,
  strataSummaryInUse,
  strataUninstallVisible,
} from "../public/strata-ui.js";

test("strata UI action matrix", () => {
  assert.equal(strataPrimaryAction({}), "install");
  assert.equal(strataPrimaryAction({ borrowed: true, cliInstalled: true, packReady: true }), "none");
  assert.equal(strataPrimaryAction({ cliInstalled: false }), "install");
  assert.equal(strataPrimaryAction({ cliInstalled: true, packReady: false }), "none");

  assert.equal(
    strataPrimaryAction({
      cliInstalled: true,
      packReady: true,
      running: false,
      providerSelected: false,
    }),
    "start",
  );

  assert.equal(
    strataPrimaryAction({
      cliInstalled: true,
      packReady: true,
      running: true,
      providerSelected: false,
    }),
    "start",
  );

  assert.equal(
    strataPrimaryAction({
      cliInstalled: true,
      packReady: true,
      running: true,
      providerSelected: true,
    }),
    "stop",
  );

  assert.equal(
    strataPrimaryAction({
      cliInstalled: true,
      packReady: true,
      running: false,
      providerSelected: true,
    }),
    "start",
  );

  assert.equal(
    strataPrimaryAction({
      cliInstalled: true,
      packReady: true,
      operationInProgress: true,
      phase: "starting",
    }),
    "starting",
  );

  assert.equal(
    strataPrimaryAction({
      cliInstalled: true,
      packReady: true,
      operationInProgress: true,
      phase: "installing-cli",
    }),
    "busy",
  );

  const cases = [
    { cliInstalled: true, packReady: true, running: true, providerSelected: true },
    { cliInstalled: true, packReady: true, running: true, providerSelected: false },
    {
      cliInstalled: true,
      packReady: true,
      operationInProgress: true,
      phase: "starting",
      providerSelected: true,
      running: false,
    },
  ];
  for (const st of cases) {
    const start = ["start", "starting"].includes(strataPrimaryAction(st));
    const stop = strataPrimaryAction(st) === "stop";
    assert.equal(
      start && stop,
      false,
      `start and stop both visible for ${JSON.stringify(st)}`,
    );
  }
});

test("strata uninstall only when fully idle", () => {
  assert.equal(
    strataUninstallVisible({
      cliInstalled: true,
      running: false,
      providerSelected: false,
    }),
    true,
  );
  assert.equal(
    strataUninstallVisible({
      cliInstalled: true,
      running: true,
      providerSelected: false,
    }),
    false,
  );
  assert.equal(
    strataUninstallVisible({
      cliInstalled: true,
      running: false,
      providerSelected: true,
    }),
    false,
  );
});

test("summary in use requires running engine", () => {
  assert.equal(
    strataSummaryInUse({
      providerSelected: true,
      operationInProgress: true,
      running: false,
    }),
    false,
  );
  assert.equal(
    strataSummaryInUse({ providerSelected: true, running: true }),
    true,
  );
});

test("mergeStrataStatusForActions prefers full snapshot", () => {
  const full = {
    cliInstalled: true,
    packReady: true,
    running: true,
    providerSelected: true,
    operationInProgress: false,
  };
  const partial = { operationInProgress: true, phase: "starting" };
  const merged = mergeStrataStatusForActions(partial, full);
  assert.equal(merged.running, true);
  assert.equal(merged.providerSelected, true);
  assert.equal(merged.operationInProgress, true);
  assert.equal(mergeStrataStatusForActions(full, partial), full);
});

test("isLocalChatEngineProvider managed locals only", () => {
  const strataOn = { providerSelected: true, running: true };
  assert.equal(
    isLocalChatEngineProvider(
      { id: "envoyhome-strata", enabled: true, placement: "local" },
      strataOn,
      null,
    ),
    true,
  );
  assert.equal(
    isLocalChatEngineProvider(
      { id: "envoyhome-local", enabled: true, placement: "local" },
      strataOn,
      { enabled: true, healthy: true, mode: "spawn" },
    ),
    false,
  );
  assert.equal(
    isLocalChatEngineProvider(
      { id: "envoyhome-local", enabled: true, placement: "local", kind: "local_spawn" },
      { providerSelected: false, running: false },
      { enabled: true, healthy: true, mode: "spawn" },
    ),
    true,
  );
  assert.equal(
    isLocalChatEngineProvider(
      { id: "my-local", enabled: true, placement: "local", kind: "local_openai_compat" },
      null,
      null,
    ),
    false,
  );
});