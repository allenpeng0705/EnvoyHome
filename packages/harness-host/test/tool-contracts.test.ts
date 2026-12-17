import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ApprovalSink,
  ApprovalStore,
  BUILTIN_TOOLS,
  ProviderHandle,
  acceptHomeToolOutput,
  checkHomeToolArgs,
  dispatchTool,
  homeToolContract,
  homeToolParameters,
  type TurnContext,
} from "../dist/index.js";
import { MixRouter } from "@envoyhome/providers";

const EXTRA = [
  "ha_list_entities",
  "ha_list_services",
  "ha_get_state",
  "ha_call_service",
  "mqtt_subscribe",
  "mqtt_read",
  "mqtt_publish",
];

test("every built-in and smart-home tool has an input and output contract", () => {
  for (const name of [...Object.keys(BUILTIN_TOOLS), ...EXTRA]) {
    const contract = homeToolContract(name);
    assert.ok(contract, name);
    assert.equal(checkHomeToolArgs(name, {}).ok, contract.parameters.safeParse({}).success);
    const parameters = homeToolParameters(name);
    assert.equal(parameters?.type, "object");
    assert.equal(parameters?.additionalProperties, true);
  }
  assert.ok(homeToolContract("skill:tea"));
  assert.ok(homeToolContract("mcp__demo__echo"));
});

test("invalid tool args are refused before the tool runs", () => {
  const missing = checkHomeToolArgs("write_file", {});
  assert.equal(missing.ok, false);
  if (missing.ok) return;
  assert.match(missing.reason, /envoyhome\.bad_params/);

  const exec = checkHomeToolArgs("exec", { command: "pwd" });
  assert.equal(exec.ok, true);
  if (!exec.ok) return;
  assert.equal(exec.args.command, "pwd");

  const browser = checkHomeToolArgs("browser", { action: "apply_form" });
  assert.equal(browser.ok, false);

  const message = checkHomeToolArgs("message", {});
  assert.equal(message.ok, false);
  const sent = checkHomeToolArgs("message", {
    channel: "telegram",
    channelAccount: "bot",
    peerId: "u1",
    text: "hi",
  });
  assert.equal(sent.ok, true);
  if (!sent.ok) return;
  assert.equal(sent.args.action, "send");

  const titled = checkHomeToolArgs("message", {
    action: "Send",
    channel: "telegram",
    channelAccount: "bot",
    peerId: "u1",
    text: "hi",
  });
  assert.equal(titled.ok, true);
  if (!titled.ok) return;
  assert.equal(titled.args.action, "send");

  const schedule = checkHomeToolArgs("schedule", { action: "Propose" });
  assert.equal(schedule.ok, true);
  if (!schedule.ok) return;
  assert.equal(schedule.args.action, "propose");
});

test("successful output keeps its text; a wrong shape is an error", () => {
  const prose = acceptHomeToolOutput("read_file", "hello");
  assert.deepEqual(prose, { ok: true, output: "hello" });
  const bad = acceptHomeToolOutput("schedule", "not json");
  assert.equal(bad.ok, false);
  const schedule = acceptHomeToolOutput(
    "schedule",
    JSON.stringify({ proposalId: "prop-1", note: "Not armed" }),
  );
  assert.equal(schedule.ok, true);
  const ha = acceptHomeToolOutput("ha_call_service", "ok");
  assert.equal(ha.ok, true);
  const state = acceptHomeToolOutput("ha_get_state", "null");
  assert.equal(state.ok, true);
});

test("dispatchTool rejects a write with no path and does not touch the jail", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-tool-contract-"));
  let wrote = 0;
  try {
    const ctx: TurnContext = {
      account_id: "alice",
      agent_id: "default",
      session_id: "s1",
      turn_id: "t1",
      sandbox_root: root,
      origin: "attended",
      policy_snapshot: { origin: "attended", tool_policy: "standard", model_mode: "local" },
    };
    const store = new ApprovalStore((id) => join(root, id));
    const result = await dispatchTool(
      {
        ctx,
        provider: new ProviderHandle({
          router: new MixRouter(undefined, undefined),
          mode: "local",
        }),
        approval: new ApprovalSink({
          store,
          policy: ctx.policy_snapshot,
          toolPolicy: "standard",
        }),
        fs: {
          writeFile: async () => {
            wrote += 1;
          },
          readFile: async () => "",
        },
      },
      { tool: "write_file", args: { content: "hi" } },
    );
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.match(result.reason, /bad_params/);
    assert.equal(wrote, 0);
    const pending = await store.listApprovals("alice");
    assert.equal(pending.length, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
