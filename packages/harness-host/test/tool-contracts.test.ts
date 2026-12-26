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

test("browser contract accepts every daemon browser action except apply_form", () => {
  const actions = [
    "navigate", "open", "back", "forward", "reload", "snapshot", "find", "diff", "resolve",
    "scroll", "act", "fill", "wait", "press", "screenshot", "screenshot_diff", "eval", "html",
    "print", "downloads", "text", "stroke",
    "stroke_batch", "tabs", "focus", "close", "start", "stop", "doctor", "status",
    "propose_form", "propose_handoff",
  ] as const;
  for (const action of actions) {
    assert.equal(checkHomeToolArgs("browser", { action }).ok, true, action);
  }
  assert.equal(checkHomeToolArgs("browser", { action: "apply_form" }).ok, false);
});

test("invalid tool args are refused before the tool runs", () => {
  const missing = checkHomeToolArgs("write_file", {});
  assert.equal(missing.ok, false);
  if (missing.ok) return;
  assert.match(missing.reason, /envoyhome\.bad_params/);
  assert.equal(missing.code, "invalid_arguments");
  assert.equal(missing.ran, false);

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

  const exported = acceptHomeToolOutput(
    "export_document",
    JSON.stringify({
      uri: "file:///tmp/note.pdf",
      bytes: 12,
      mimeType: "application/pdf",
      format: "pdf",
    }),
  );
  assert.equal(exported.ok, true);
  const exportGap = acceptHomeToolOutput(
    "export_document",
    JSON.stringify({ bytes: 12, mimeType: "application/pdf", format: "pdf" }),
  );
  assert.equal(exportGap.ok, false);
  if (exportGap.ok) return;
  assert.match(exportGap.reason, /uri:/);
  assert.equal(exportGap.code, "invalid_output");
  assert.equal(exportGap.ran, true);
});

test("null on an optional field is treated as omitted", () => {
  const write = checkHomeToolArgs("write_file", { path: "a.txt", content: null });
  assert.equal(write.ok, true);
  if (!write.ok) return;
  assert.equal("content" in write.args, false);
  assert.equal(write.args.path, "a.txt");

  const pathNull = checkHomeToolArgs("write_file", { path: null, content: "hi" });
  assert.equal(pathNull.ok, false);
  if (pathNull.ok) return;
  assert.match(pathNull.reason, /path/);
  assert.equal(pathNull.code, "invalid_arguments");
  assert.equal(pathNull.ran, false);

  const listed = checkHomeToolArgs("list_dir", { path: null });
  assert.equal(listed.ok, true);
  if (!listed.ok) return;
  assert.equal("path" in listed.args, false);

  const sessions = checkHomeToolArgs("sessions_list", { limit: null });
  assert.equal(sessions.ok, true);
  if (!sessions.ok) return;
  assert.equal("limit" in sessions.args, false);

  const shell = checkHomeToolArgs("exec", { cmd: null, command: "pwd" });
  assert.equal(shell.ok, true);
  if (!shell.ok) return;
  assert.equal(shell.args.command, "pwd");
  assert.equal("cmd" in shell.args, false);

  const generated = checkHomeToolArgs("image_generate", { prompt: "cat", wait: null });
  assert.equal(generated.ok, true);
  if (!generated.ok) return;
  assert.equal("wait" in generated.args, false);

  const message = checkHomeToolArgs("message", {
    action: null,
    channel: "telegram",
    channelAccount: "bot",
    peerId: null,
    senderId: "u1",
    text: "hi",
    reaction: null,
  });
  assert.equal(message.ok, true);
  if (!message.ok) return;
  assert.equal(message.args.action, "send");
  assert.equal(message.args.senderId, "u1");
  assert.equal("peerId" in message.args, false);
  assert.equal("reaction" in message.args, false);

  const image = checkHomeToolArgs("view_image", {
    path: null,
    uri: "https://example.com/a.png",
  });
  assert.equal(image.ok, true);
  if (!image.ok) return;
  assert.equal(image.args.uri, "https://example.com/a.png");
  const imageGap = checkHomeToolArgs("view_image", { path: null, uri: null });
  assert.equal(imageGap.ok, false);

  const history = checkHomeToolArgs("sessions_history", {
    sessionId: "s1",
    limit: 5,
    pageStart: null,
  });
  assert.equal(history.ok, true);
  if (!history.ok) return;
  assert.equal(history.args.limit, 5);
  assert.equal(history.args.pageStart, null);

  const schedule = checkHomeToolArgs("schedule", { action: null, note: "later" });
  assert.equal(schedule.ok, true);
  if (!schedule.ok) return;
  assert.equal("action" in schedule.args, false);
  assert.equal(schedule.args.note, "later");

  const deleted = checkHomeToolArgs("skill_propose", {
    action: "delete",
    id: "tea",
    content: null,
  });
  assert.equal(deleted.ok, true);

  const exported = acceptHomeToolOutput(
    "export_document",
    JSON.stringify({
      uri: "file:///tmp/note.pdf",
      bytes: 12,
      mimeType: "application/pdf",
      format: "pdf",
      engine: null,
      quality: null,
    }),
  );
  assert.equal(exported.ok, true);
  if (!exported.ok) return;
  assert.match(exported.output, /"engine":null/);

  const exportNullUri = acceptHomeToolOutput(
    "export_document",
    JSON.stringify({
      uri: null,
      bytes: 12,
      mimeType: "application/pdf",
      format: "pdf",
    }),
  );
  assert.equal(exportNullUri.ok, false);
  if (exportNullUri.ok) return;
  assert.match(exportNullUri.reason, /uri/);
  assert.equal(exportNullUri.ran, true);

  const query = acceptHomeToolOutput(
    "sql_query",
    JSON.stringify({ rows: 0, cols: 0, summary: "ok", loaded: ["t"] }),
  );
  assert.equal(query.ok, true);
  const pending = acceptHomeToolOutput(
    "image_generate",
    JSON.stringify({ ok: true, jobId: "j1", status: "pending", path: null }),
  );
  assert.equal(pending.ok, true);
});

test("message react and reply require the fields the action uses", () => {
  const base = { channel: "telegram", channelAccount: "bot", peerId: "u1" };
  const reactGap = checkHomeToolArgs("message", { ...base, action: "react" });
  assert.equal(reactGap.ok, false);
  if (reactGap.ok) return;
  assert.match(reactGap.reason, /reaction/);
  const react = checkHomeToolArgs("message", {
    ...base,
    action: "react",
    reaction: "ok",
    rawRef: "m1",
  });
  assert.equal(react.ok, true);

  const replyGap = checkHomeToolArgs("message", { ...base, action: "reply", rawRef: "m1" });
  assert.equal(replyGap.ok, false);
  if (replyGap.ok) return;
  assert.match(replyGap.reason, /text/);
  const reply = checkHomeToolArgs("message", {
    ...base,
    action: "Reply",
    rawRef: "m1",
    text: "noted",
  });
  assert.equal(reply.ok, true);
  if (!reply.ok) return;
  assert.equal(reply.args.action, "reply");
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
