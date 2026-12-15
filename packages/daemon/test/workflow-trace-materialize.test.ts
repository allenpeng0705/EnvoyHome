// Design §7.2.2–§7.2.3 — workflowYamlFromToolTrace unit tests.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  WORKFLOW_AUTO_SAVE_PHRASE,
  suggestWorkflowKeyword,
  workflowYamlFromToolTrace,
} from "../dist/workflow-trace-materialize.js";
import { WorkflowTurnTraceStore } from "../dist/workflow-turn-trace.js";

const known = new Set([
  "table_transform",
  "export_document",
  "sql_load",
  "ask_user",
]);

const tableMarkdown = "| A | B |\n|---|---|\n| 1 | 2 |";

function twoStepTrace() {
  return [
    {
      name: "table_transform",
      ok: true,
      args: { op: "normalize", markdown: tableMarkdown },
      resultText: JSON.stringify({ preview: "| A | B |", uri: "output/t.csv" }),
    },
    {
      name: "export_document",
      ok: true,
      args: { format: "csv", title: "out", markdown: tableMarkdown },
      resultText: JSON.stringify({ uri: "output/out.csv" }),
    },
  ];
}

test("WORKFLOW_AUTO_SAVE_PHRASE matches Owner save intent", () => {
  assert.ok(WORKFLOW_AUTO_SAVE_PHRASE.test("please save this as a workflow"));
  assert.ok(!WORKFLOW_AUTO_SAVE_PHRASE.test("export the table"));
});

test("workflowYamlFromToolTrace: minEligible 1 for explicit path", () => {
  const built = workflowYamlFromToolTrace({
    userText: "normalize",
    knownTools: known,
    minEligible: 1,
    steps: [twoStepTrace()[0]!],
  });
  assert.ok(built);
  assert.match(built!.yaml, /enabled: false/);
});

test("workflowYamlFromToolTrace: minEligible 2 rejects single tool", () => {
  const built = workflowYamlFromToolTrace({
    userText: "normalize",
    knownTools: known,
    minEligible: 2,
    steps: [twoStepTrace()[0]!],
  });
  assert.equal(built, null);
});

test("workflowYamlFromToolTrace: skips AUTO_SAVE_SKIP tools", () => {
  const built = workflowYamlFromToolTrace({
    userText: "ask",
    knownTools: known,
    minEligible: 1,
    steps: [{ name: "ask_user", ok: true, args: { question: "?" } }],
  });
  assert.equal(built, null);
});

test("workflowYamlFromToolTrace: suggestKeyword adds match.keywords", () => {
  const built = workflowYamlFromToolTrace({
    userText: "clean and export weekly report",
    knownTools: known,
    minEligible: 2,
    suggestKeyword: true,
    steps: twoStepTrace(),
  });
  assert.ok(built);
  assert.match(built!.yaml, /keywords:/);
});

test("workflowYamlFromToolTrace: args_from strips redundant export args", () => {
  const built = workflowYamlFromToolTrace({
    userText: "pipe",
    knownTools: known,
    minEligible: 2,
    steps: twoStepTrace(),
  });
  assert.ok(built);
  assert.match(built!.yaml, /args_from:/);
  assert.doesNotMatch(built!.yaml, /markdown:.*\| A \|/);
});

test("suggestWorkflowKeyword: save phrase uses stable hash suffix", () => {
  const kw = suggestWorkflowKeyword("save this as a workflow", "abcd1234");
  assert.equal(kw, "saved workflow abcd1234");
});

test("WorkflowTurnTraceStore: archive + getArchived + dropArchivedForTests", () => {
  const store = new WorkflowTurnTraceStore();
  store.start("t1", {
    accountId: "a",
    userText: "hi",
    origin: "attended",
  });
  store.recordToolCall("t1", "table_transform", '{"op":"normalize"}');
  store.recordToolResult("t1", "table_transform", '{"ok":true}');
  store.archive("t1");
  assert.ok(store.getArchived("t1"));
  store.dropArchivedForTests("t1");
  assert.equal(store.getArchived("t1"), undefined);
});