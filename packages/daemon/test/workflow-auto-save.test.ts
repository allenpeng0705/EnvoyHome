// Design §7.2.2 — V-DAG-10 (partial): auto putWorkflow from attended tool trace.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { flushLoop, __resetActiveXForTests } from "@envoyhome/test-utils";
import type { CompletionRequest, ModelProvider } from "@envoyhome/providers";
import { startDaemon, type RunningDaemon } from "../dist/index.js";
import { workflowYamlFromToolTrace } from "../dist/workflow-trace-materialize.js";

const daemons: RunningDaemon[] = [];

after(async () => {
  __resetActiveXForTests();
  for (const d of daemons.splice(0)) {
    await d.stop().catch(() => undefined);
  }
});

async function boot() {
  const stateDir = await mkdtemp(join(tmpdir(), "envoyhome-wf-auto-"));
  const daemon = await startDaemon({
    config: { wsPort: 0, httpPort: 0, stateDir, hatchApiKey: "k" },
    packageVersion: "0.0.0-test",
  });
  daemons.push(daemon);
  return {
    daemon,
    stateDir,
    cleanup: async () => {
      await daemon.turns.drainForTests().catch(() => undefined);
      await daemon.stop().catch(() => undefined);
      const idx = daemons.indexOf(daemon);
      if (idx >= 0) daemons.splice(idx, 1);
      await rm(stateDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    },
  };
}

test("workflowYamlFromToolTrace builds disabled linear workflow", () => {
  const known = new Set(["table_transform", "export_document"]);
  const built = workflowYamlFromToolTrace({
    userText: "clean and export",
    knownTools: known,
    steps: [
      {
        name: "table_transform",
        ok: true,
        args: { op: "normalize", sourcePath: "documents/sales.csv" },
        resultText: JSON.stringify({
          preview: "| Region | Sales |",
          uri: "output/tables/normalize.csv",
        }),
      },
      {
        name: "export_document",
        ok: true,
        args: { format: "csv", title: "out" },
        resultText: JSON.stringify({ uri: "output/exports/out.csv" }),
      },
    ],
  });
  assert.ok(built);
  assert.match(built!.yaml, /enabled: false/);
  assert.match(built!.yaml, /table_transform/);
  assert.match(built!.yaml, /export_document/);
});

async function runPhrasePlannedTurn(daemon: RunningDaemon, accountId: string, autoSave: boolean) {
  if (autoSave) {
    await daemon.turns.policy.write(accountId, { workflowAutoSaveFromAgent: true });
  }
  const session = await daemon.turns.openSession({ accountId });
  const sessionId = session.sessionId as string;
  const tableMarkdown = "| Region | Sales |\n|--------|------:|\n| North | 12 |\n| South | 9 |";

  let finished: Record<string, unknown> | undefined;
  daemon.events.asNodeService().on("home:turn-finished", (p) => {
    const row = p as { sessionId?: string };
    if (row.sessionId === sessionId) finished = p as Record<string, unknown>;
  });

  await daemon.turns.sendMessage({
    accountId,
    sessionId,
    text: "save this as a workflow",
    callerKind: "loopback-owner",
    plannedTools: [
      {
        tool: "table_transform",
        args: { op: "normalize", markdown: tableMarkdown },
      },
      {
        tool: "export_document",
        args: {
          format: "csv",
          title: "auto-save-sample",
          markdown: tableMarkdown,
        },
      },
    ],
    completionText: "Exported.",
  });

  for (let i = 0; i < 120 && daemon.turns.activeTurnCount() > 0; i++) {
    await flushLoop(5);
  }
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && !finished) {
    await flushLoop(5);
  }
  return { sessionId, finished };
}

test("V-DAG-10: phrase + planned tools auto-save account workflow", async () => {
  const { daemon, cleanup } = await boot();
  try {
    const accountId = "alice";
    await daemon.accounts.create({ accountId, displayName: "Alice" });
    const { finished } = await runPhrasePlannedTurn(daemon, accountId, true);
    assert.ok(finished, "turn finished");
    assert.ok(
      typeof finished!.workflowSavedId === "string" && finished!.workflowSavedId.length > 0,
      "expected workflowSavedId on turn-finished",
    );

    await daemon.workflows.ensureLoaded();
    const def = daemon.workflows.getDef(String(finished!.workflowSavedId), accountId);
    assert.ok(def);
    assert.equal(def!.enabled, false);
    assert.equal(def!.steps.length, 2);
  } finally {
    await cleanup();
  }
});

test("V-DAG-10: parent Agent native tools auto-save (no plannedTools)", async () => {
  const tableMarkdown = "| Region | Sales |\n|--------|------:|\n| North | 12 |\n| South | 9 |";
  const prev = process.env.ENVOYHOME_PARENT_AGENT;
  const { daemon, cleanup } = await boot();
  try {
    delete process.env.ENVOYHOME_PARENT_AGENT;
    const accountId = "carol";
    await daemon.accounts.create({ accountId, displayName: "Carol" });
    await daemon.turns.policy.write(accountId, { workflowAutoSaveFromAgent: true });
    let roundIdx = 0;
    const rounds: Array<{
      toolCalls?: Array<{ id: string; name: string; args: Record<string, unknown> }>;
      text?: string;
    }> = [
      {
        toolCalls: [
          { id: "c1", name: "table_transform", args: { op: "normalize", markdown: tableMarkdown } },
        ],
      },
      {
        toolCalls: [
          {
            id: "c2",
            name: "export_document",
            args: { format: "csv", title: "parent-auto", markdown: tableMarkdown },
          },
        ],
      },
      { text: "Done." },
    ];
    const stub: ModelProvider = {
      id: "stub-parent-wf",
      kind: "llama-cpp",
      label: "stub",
      async complete(req: CompletionRequest) {
        while (roundIdx < rounds.length) {
          const step = rounds[roundIdx]!;
          if (step.toolCalls?.length) {
            if (req.tools?.length) {
              roundIdx += 1;
              return {
                text: "",
                model: "stub",
                toolCalls: step.toolCalls,
                usage: { promptTokens: 1, completionTokens: 1 },
              };
            }
            break;
          }
          if (typeof step.text === "string") {
            roundIdx += 1;
            return {
              text: step.text,
              model: "stub",
              usage: { promptTokens: 1, completionTokens: 1 },
            };
          }
          roundIdx += 1;
        }
        return { text: "done", model: "stub", usage: { promptTokens: 1, completionTokens: 1 } };
      },
      describe() {
        return {
          id: "stub-parent-wf",
          kind: "llama-cpp",
          label: "stub",
          hasSecret: false,
          supportsTools: true,
        };
      },
    };
    daemon.providers.getRouter().setLocal(stub);
    const opened = await daemon.turns.openSession({ accountId });
    const sessionId = String(opened.sessionId);
    let finished: Record<string, unknown> | undefined;
    daemon.events.asNodeService().on("home:turn-finished", (p) => {
      if ((p as { sessionId?: string }).sessionId === sessionId) {
        finished = p as Record<string, unknown>;
      }
    });
    await daemon.turns.sendMessage({
      accountId,
      sessionId,
      text: "save this as a workflow",
      callerKind: "loopback-owner",
      origin: "attended",
    });
    for (let i = 0; i < 120 && daemon.turns.activeTurnCount() > 0; i++) {
      await flushLoop(5);
    }
    assert.ok(finished, "turn finished");
    assert.ok(
      typeof finished!.workflowSavedId === "string" && finished!.workflowSavedId.length > 0,
    );
  } finally {
    if (prev === undefined) delete process.env.ENVOYHOME_PARENT_AGENT;
    else process.env.ENVOYHOME_PARENT_AGENT = prev;
    await cleanup();
  }
});

test("§7.2.3: putWorkflowFromTurn suggestKeyword + explicit event source", async () => {
  const { daemon, cleanup } = await boot();
  try {
    const accountId = "frank";
    await daemon.accounts.create({ accountId, displayName: "Frank" });
    const { finished } = await runPhrasePlannedTurn(daemon, accountId, false);
    assert.ok(finished);
    const turnId = String(finished!.turnId ?? "");
    let saved: { source?: string; workflowId?: string } | undefined;
    daemon.events.asNodeService().on("home:workflow-auto-saved", (p) => {
      saved = p as { source?: string; workflowId?: string };
    });
    const put = await daemon.turns.putWorkflowFromTurn({
      accountId,
      turnId,
      suggestKeyword: true,
    });
    assert.equal(put.ok, true);
    if (put.ok) {
      await daemon.workflows.ensureLoaded();
      const def = daemon.workflows.getDef(put.id, accountId);
      assert.ok(def);
      assert.ok(def!.match.keywords && def!.match.keywords.length > 0);
      assert.equal(saved?.source, "explicit");
      assert.equal(saved?.workflowId, put.id);
    }
  } finally {
    await cleanup();
  }
});

test("§7.2.3: putWorkflowFromTurn account_not_bound", async () => {
  const { daemon, cleanup } = await boot();
  try {
    await daemon.accounts.create({ accountId: "owner-a", displayName: "A" });
    await daemon.accounts.create({ accountId: "owner-b", displayName: "B" });
    const { finished } = await runPhrasePlannedTurn(daemon, "owner-a", false);
    assert.ok(finished);
    const turnId = String(finished!.turnId ?? "");
    const put = await daemon.turns.putWorkflowFromTurn({
      accountId: "owner-b",
      turnId,
    });
    assert.equal(put.ok, false);
    if (!put.ok) {
      assert.equal(put.message, "envoyhome.account_not_bound");
    }
  } finally {
    await cleanup();
  }
});

test("§7.2.3: putWorkflowFromTurn replaced on same trace hash", async () => {
  const { daemon, cleanup } = await boot();
  try {
    const accountId = "gina";
    await daemon.accounts.create({ accountId, displayName: "Gina" });
    const { finished } = await runPhrasePlannedTurn(daemon, accountId, false);
    const turnId = String(finished!.turnId ?? "");
    const first = await daemon.turns.putWorkflowFromTurn({ accountId, turnId });
    const second = await daemon.turns.putWorkflowFromTurn({ accountId, turnId });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    if (first.ok && second.ok) {
      assert.equal(first.id, second.id);
      assert.equal(second.replaced, true);
    }
  } finally {
    await cleanup();
  }
});

test("V-DAG-11: unattended turn does not persist lastWorkflowMaterialize", async () => {
  const { daemon, stateDir, cleanup } = await boot();
  try {
    const accountId = "hank";
    await daemon.accounts.create({ accountId, displayName: "Hank" });
    const { sessionId, finished: attended } = await runPhrasePlannedTurn(
      daemon,
      accountId,
      false,
    );
    assert.ok(attended);
    const attendedTurnId = String(attended!.turnId ?? "");
    const metaPath = join(
      stateDir,
      "accounts",
      accountId,
      "sessions",
      sessionId,
      "meta.json",
    );
    let meta = JSON.parse(await readFile(metaPath, "utf8")) as {
      lastWorkflowMaterialize?: { turnId?: string };
    };
    assert.equal(meta.lastWorkflowMaterialize?.turnId, attendedTurnId);

    daemon.events.asNodeService().on("home:turn-finished", () => undefined);
    await daemon.turns.sendMessage({
      accountId,
      sessionId,
      text: "unattended tick",
      callerKind: "schedule",
      origin: "unattended",
      plannedTools: [
        {
          tool: "table_transform",
          args: { op: "normalize", markdown: "| A |\n|--|\n|1|" },
        },
      ],
      completionText: "ok",
    });
    for (let i = 0; i < 120 && daemon.turns.activeTurnCount() > 0; i++) {
      await flushLoop(5);
    }
    meta = JSON.parse(await readFile(metaPath, "utf8")) as {
      lastWorkflowMaterialize?: { turnId?: string };
    };
    assert.equal(
      meta.lastWorkflowMaterialize?.turnId,
      attendedTurnId,
      "unattended finish must not overwrite attended materialize hint",
    );
  } finally {
    await cleanup();
  }
});

test("§7.2.3: putWorkflowFromTurn without Memory auto-save", async () => {
  const { daemon, cleanup } = await boot();
  try {
    const accountId = "dana";
    await daemon.accounts.create({ accountId, displayName: "Dana" });
    const { finished } = await runPhrasePlannedTurn(daemon, accountId, false);
    assert.ok(finished, "turn finished");
    assert.equal(finished!.workflowSavedId, undefined);
    const turnId = String(finished!.turnId ?? "");
    assert.ok(turnId.length > 0);
    const put = await daemon.turns.putWorkflowFromTurn({ accountId, turnId });
    assert.equal(put.ok, true);
    if (put.ok) {
      assert.ok(put.id.length > 0);
      const def = daemon.workflows.getDef(put.id, accountId);
      assert.ok(def);
      assert.equal(def!.enabled, false);
    }
  } finally {
    await cleanup();
  }
});

test("§7.2.3: putWorkflowFromTurn trace not found", async () => {
  const { daemon, cleanup } = await boot();
  try {
    const accountId = "ivy";
    await daemon.accounts.create({ accountId, displayName: "Ivy" });
    const put = await daemon.turns.putWorkflowFromTurn({
      accountId,
      turnId: "00000000-0000-4000-8000-000000000000",
    });
    assert.equal(put.ok, false);
    if (!put.ok) {
      assert.equal(put.message, "envoyhome.workflow_trace_not_found");
    }
  } finally {
    await cleanup();
  }
});

test("§7.2.3: putWorkflowFromTurn session meta when archive evicted", async () => {
  const { daemon, stateDir, cleanup } = await boot();
  try {
    const accountId = "carla";
    await daemon.accounts.create({ accountId, displayName: "Carla" });
    const { sessionId, finished } = await runPhrasePlannedTurn(daemon, accountId, false);
    assert.ok(finished, "turn finished");
    const turnId = String(finished!.turnId ?? "");
    assert.ok(turnId.length > 0);
    const metaPath = join(
      stateDir,
      "accounts",
      accountId,
      "sessions",
      sessionId,
      "meta.json",
    );
    const meta = JSON.parse(await readFile(metaPath, "utf8")) as {
      lastWorkflowMaterialize?: { turnId?: string };
    };
    assert.equal(meta.lastWorkflowMaterialize?.turnId, turnId);
    daemon.turns.__dropWorkflowArchivedForTests(turnId);
    const put = await daemon.turns.putWorkflowFromTurn({
      accountId,
      turnId,
      sessionId,
    });
    assert.equal(put.ok, true);
  } finally {
    await cleanup();
  }
});

test("V-DAG-11: putWorkflowFromTurn refuses unattended trace", async () => {
  const { daemon, cleanup } = await boot();
  try {
    const accountId = "eve";
    await daemon.accounts.create({ accountId, displayName: "Eve" });
    const session = await daemon.turns.openSession({ accountId });
    const sessionId = session.sessionId as string;
    const tableMarkdown = "| A | B |\n|---|---|\n| 1 | 2 |";

    let finished: Record<string, unknown> | undefined;
    daemon.events.asNodeService().on("home:turn-finished", (p) => {
      const row = p as { sessionId?: string };
      if (row.sessionId === sessionId) finished = p as Record<string, unknown>;
    });

    await daemon.turns.sendMessage({
      accountId,
      sessionId,
      text: "run tools unattended",
      callerKind: "schedule",
      origin: "unattended",
      plannedTools: [
        {
          tool: "table_transform",
          args: { op: "normalize", markdown: tableMarkdown },
        },
      ],
      completionText: "Done.",
    });
    for (let i = 0; i < 120 && daemon.turns.activeTurnCount() > 0; i++) {
      await flushLoop(5);
    }
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && !finished) {
      await flushLoop(5);
    }
    assert.ok(finished, "turn finished");
    const turnId = String(finished!.turnId ?? "");
    assert.ok(turnId.length > 0);
    const put = await daemon.turns.putWorkflowFromTurn({
      accountId,
      turnId,
      sessionId,
    });
    assert.equal(put.ok, false);
    if (!put.ok) {
      assert.equal(put.message, "envoyhome.workflow_trace_unattended");
    }
  } finally {
    await cleanup();
  }
});

test("V-DAG-10: default off does not auto-save", async () => {
  const { daemon, cleanup } = await boot();
  try {
    const accountId = "bob";
    await daemon.accounts.create({ accountId, displayName: "Bob" });
    const before = daemon.workflows.list(accountId).length;
    const { finished } = await runPhrasePlannedTurn(daemon, accountId, false);
    assert.ok(finished, "turn finished");
    assert.equal(finished!.workflowSavedId, undefined);
    assert.equal(daemon.workflows.list(accountId).length, before);
  } finally {
    await cleanup();
  }
});