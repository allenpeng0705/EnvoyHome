// Product 0.7.1 — schedule approval UX + desktop push mirror (integration scenarios).

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flushLoop, __resetActiveXForTests } from "@envoyhome/test-utils";
import { ApprovalSink, ApprovalStore } from "@envoyhome/harness-host";
import {
  accountIdForLoopbackAttention,
  LoopbackAttention,
  LOOPBACK_ATTENTION_MS,
  startDaemon,
  type RunningDaemon,
} from "../dist/index.js";
import { homePaths } from "../dist/home-paths.js";
import { runExtendedWorkflowTool } from "../dist/workflow-tools.js";
import { isScheduleProposalArmed } from "../dist/schedule/session-arm.js";

async function boot(): Promise<{
  daemon: RunningDaemon;
  stateDir: string;
  cleanup: () => Promise<void>;
}> {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-071-"));
  const daemon = await startDaemon({
    config: { wsPort: 0, httpPort: 0, stateDir, hatchApiKey: "k" },
    packageVersion: "0.7.1-test",
  });
  return {
    daemon,
    stateDir,
    cleanup: async () => {
      __resetActiveXForTests();
      await daemon.turns.drainForTests(20_000).catch(() => undefined);
      await daemon.stop().catch(() => undefined);
      await flushLoop(10);
      await rm(stateDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 40 });
    },
  };
}

async function waitTranscript(
  daemon: RunningDaemon,
  accountId: string,
  sessionId: string,
  re: RegExp,
  ms = 12_000,
): Promise<string> {
  const deadline = Date.now() + ms;
  let joined = "";
  while (Date.now() < deadline) {
    await flushLoop();
    joined = (await daemon.turns.getTranscript(accountId, sessionId))
      .map((m) => String(m["text"] ?? ""))
      .join("\n");
    if (re.test(joined)) return joined;
    await new Promise((r) => setTimeout(r, 30));
  }
  return joined;
}

test("onProposalConfirmed records scheduleArmedProposals on session", async () => {
  const { daemon, cleanup } = await boot();
  try {
    await daemon.accounts.create({ accountId: "alice", displayName: "Alice" });
    const session = await daemon.turns.sessions.open({ accountId: "alice", title: "t" });
    await daemon.schedules.watchAccount("alice");
    const proposal = await daemon.schedules.proposeFromText(
      "alice",
      "tomorrow at 9am remind me to stretch",
      undefined,
      { sessionId: session.sessionId },
    );
    assert.ok(!("error" in proposal));
    if ("error" in proposal) return;
    await daemon.schedules.confirmProposal("alice", proposal.proposalId);
    const meta = await daemon.turns.sessions.get("alice", session.sessionId);
    assert.equal(isScheduleProposalArmed(meta, proposal.proposalId), true);
  } finally {
    await cleanup();
  }
});

test("sendMessage: NL delete removes sole user job (no model)", async () => {
  const { daemon, cleanup } = await boot();
  try {
    await daemon.accounts.create({ accountId: "alice", displayName: "Alice" });
    await daemon.schedules.watchAccount("alice");
    const session = await daemon.turns.sessions.open({ accountId: "alice", title: "t" });
    const proposal = await daemon.schedules.proposeFromText("alice", "tomorrow 9am stretch", undefined, {
      sessionId: session.sessionId,
    });
    assert.ok(!("error" in proposal));
    if ("error" in proposal) return;
    await daemon.schedules.confirmProposal("alice", proposal.proposalId);
    const userJobs = (await daemon.schedules.store.listJobs("alice")).filter(
      (j) => j.payload.kind !== "system",
    );
    assert.equal(userJobs.length, 1);

    await daemon.turns.sendMessage({
      accountId: "alice",
      sessionId: session.sessionId,
      text: "delete this reminder",
      callerKind: "loopback-owner",
      origin: "attended",
    });
    const transcript = await waitTranscript(daemon, "alice", session.sessionId, /Removed:/i);
    assert.match(transcript, /Removed:/i);
    assert.equal(
      (await daemon.schedules.store.listJobs("alice")).filter((j) => j.payload.kind !== "system")
        .length,
      0,
    );
    const meta = await daemon.turns.sessions.get("alice", session.sessionId);
    assert.equal(meta?.scheduleMutationConsent?.action, "remove");
  } finally {
    await cleanup();
  }
});

test("sendMessage: short yes confirms pendingScheduleConfirm", async () => {
  const { daemon, cleanup } = await boot();
  try {
    await daemon.accounts.create({ accountId: "alice", displayName: "Alice" });
    await daemon.schedules.watchAccount("alice");
    const session = await daemon.turns.sessions.open({ accountId: "alice", title: "t" });
    const proposal = await daemon.schedules.proposeFromText(
      "alice",
      "tomorrow at 8am standup",
      undefined,
      { sessionId: session.sessionId },
    );
    assert.ok(!("error" in proposal));
    if ("error" in proposal) return;
    await daemon.turns.sessions.patchMeta("alice", session.sessionId, {
      pendingScheduleConfirm: {
        proposalId: proposal.proposalId,
        resolvedLocal: proposal.resolvedLocal,
        createdAt: new Date().toISOString(),
        expiresAt: proposal.expiresAt,
      },
    });
    const before = (await daemon.schedules.store.listJobs("alice")).length;
    await daemon.turns.sendMessage({
      accountId: "alice",
      sessionId: session.sessionId,
      text: "yes",
      callerKind: "loopback-owner",
      origin: "attended",
    });
    await waitTranscript(daemon, "alice", session.sessionId, /^Set:/m);
    const after = (await daemon.schedules.store.listJobs("alice")).length;
    assert.equal(after, before + 1);
    const meta = await daemon.turns.sessions.get("alice", session.sessionId);
    assert.equal(meta?.pendingScheduleConfirm, undefined);
    assert.equal(isScheduleProposalArmed(meta, proposal.proposalId), true);
  } finally {
    await cleanup();
  }
});

test("sendMessage: yes on expired pending fails closed (no false Set)", async () => {
  const { daemon, cleanup } = await boot();
  try {
    await daemon.accounts.create({ accountId: "alice", displayName: "Alice" });
    await daemon.schedules.watchAccount("alice");
    const session = await daemon.turns.sessions.open({ accountId: "alice", title: "t" });
    const proposal = await daemon.schedules.proposeFromText(
      "alice",
      "tomorrow at 8am standup",
      undefined,
      { sessionId: session.sessionId },
    );
    assert.ok(!("error" in proposal));
    if ("error" in proposal) return;
    await daemon.turns.sessions.patchMeta("alice", session.sessionId, {
      pendingScheduleConfirm: {
        proposalId: proposal.proposalId,
        resolvedLocal: proposal.resolvedLocal,
        createdAt: new Date().toISOString(),
        expiresAt: proposal.expiresAt,
      },
    });
    await daemon.schedules.dismissExpiredProposal("alice", proposal.proposalId);
    const before = (await daemon.schedules.store.listJobs("alice")).length;
    await daemon.turns.sendMessage({
      accountId: "alice",
      sessionId: session.sessionId,
      text: "yes",
      callerKind: "loopback-owner",
      origin: "attended",
    });
    const transcript = await waitTranscript(
      daemon,
      "alice",
      session.sessionId,
      /expired|could not be set/i,
    );
    assert.doesNotMatch(transcript, /^Set:/m);
    assert.equal((await daemon.schedules.store.listJobs("alice")).length, before);
  } finally {
    await cleanup();
  }
});

test("schedule confirm tool is idempotent when proposal already armed", async () => {
  const { daemon, cleanup } = await boot();
  try {
    await daemon.accounts.create({ accountId: "alice", displayName: "Alice" });
    await daemon.schedules.watchAccount("alice");
    const session = await daemon.turns.sessions.open({ accountId: "alice", title: "t" });
    const proposal = await daemon.schedules.proposeFromText("alice", "in 2 hours water", undefined, {
      sessionId: session.sessionId,
    });
    assert.ok(!("error" in proposal));
    if ("error" in proposal) return;
    const job = await daemon.schedules.confirmProposal("alice", proposal.proposalId);
    const raw = await runExtendedWorkflowTool({
      tool: "schedule",
      args: { action: "confirm", proposalId: proposal.proposalId },
      skills: daemon.skills,
      channels: daemon.channels,
      paths: homePaths(daemon.config.stateDir),
      accountId: "alice",
      origin: "attended",
      schedules: daemon.schedules,
      workflows: daemon.workflows,
      sessions: daemon.turns.sessions,
      sessionId: session.sessionId,
    });
    const parsed = JSON.parse(raw) as { alreadyConfirmed?: boolean; job?: { id: string } };
    assert.equal(parsed.alreadyConfirmed, true);
    assert.equal(parsed.job?.id, job.id);
  } finally {
    await cleanup();
  }
});

test("ApprovalSink skips schedule remove after NL mutation consent", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-071-mut-ask-"));
  const store = new ApprovalStore((id) => join(root, id));
  try {
    let asked = 0;
    const sink = new ApprovalSink({
      store,
      policy: { origin: "attended", tool_policy: "standard", model_mode: "cloud" },
      toolPolicy: "standard",
      onApprovalNeeded: () => {
        asked += 1;
      },
      waitForAnswer: async () => "allow",
      scheduleMutationSkipAsk: async (args) => {
        return (
          args.action === "remove" &&
          args.jobId === "job-9"
        );
      },
    });
    const denied = await sink.authorize({
      accountId: "alice",
      agentId: "default",
      turnId: "t1",
      tool: "schedule",
      args: { action: "remove", jobId: "job-9" },
    });
    assert.equal(denied, "allowed");
    assert.equal(asked, 0);

    asked = 0;
    const mustAsk = await sink.authorize({
      accountId: "alice",
      agentId: "default",
      turnId: "t2",
      tool: "schedule",
      args: { action: "remove", jobId: "other" },
    });
    assert.equal(mustAsk, "allowed");
    assert.ok(asked >= 1, "unknown jobId still flows through approval");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("loopback attention RPC helper + idle window", () => {
  assert.equal(
    accountIdForLoopbackAttention("home.sendMessage", { accountId: "alice" }),
    "alice",
  );
  assert.equal(accountIdForLoopbackAttention("home.hello", { accountId: "alice" }), undefined);
  const loopback = new LoopbackAttention();
  const t0 = 1_000_000;
  loopback.touch("alice", t0);
  assert.equal(loopback.isAttended("alice", LOOPBACK_ATTENTION_MS, t0 + 1_000), true);
  assert.equal(
    loopback.isAttended("alice", LOOPBACK_ATTENTION_MS, t0 + LOOPBACK_ATTENTION_MS + 1),
    false,
  );
});