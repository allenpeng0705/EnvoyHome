import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { flushLoop } from "@envoyhome/test-utils";
import { startDaemon, type RunningDaemon } from "../dist/index.js";

async function boot() {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-super-"));
  const daemon = await startDaemon({
    config: { wsPort: 0, httpPort: 0, stateDir, hatchApiKey: "k" },
    packageVersion: "0.0.0-test",
  });
  return {
    daemon,
    cleanup: async () => {
      await daemon.turns.drainForTests().catch(() => undefined);
      await daemon.stop().catch(() => undefined);
      await rm(stateDir, { recursive: true, force: true });
    },
  };
}

async function waitForApproval(
  daemon: RunningDaemon,
  accountId: string,
  ms = 8_000,
): Promise<{ id: string; turnId: string; argsDigest: string }> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    await flushLoop();
    const { approvals } = (await daemon.turns.listApprovals(accountId)) as {
      approvals: Array<{ id: string; turnId: string; argsDigest: string }>;
    };
    if (approvals.length > 0) return approvals[approvals.length - 1]!;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("approval timeout");
}

test("new sendMessage supersedes prior turn and denies its approval", async () => {
  const { daemon, cleanup } = await boot();
  try {
    await daemon.accounts.create({ accountId: "alice", displayName: "Alice" });
    const sessionId = (
      await daemon.turns.sessions.open({ accountId: "alice", title: "t" })
    ).sessionId;

    const argsA = { cmd: "echo one" };
    void daemon.turns.sendMessage({
      accountId: "alice",
      sessionId,
      text: "first",
      callerKind: "loopback-owner",
      plannedTools: [{ tool: "exec", args: argsA, summary: "one" }],
      completionText: "done-a",
    });
    const a1 = await waitForApproval(daemon, "alice");

    await daemon.turns.sendMessage({
      accountId: "alice",
      sessionId,
      text: "second",
      callerKind: "loopback-owner",
      plannedTools: [{ tool: "read_file", args: { path: "sandbox/README.md" }, summary: "read" }],
      completionText: "done-b",
    });

    const listed = (await daemon.turns.listApprovals("alice")) as {
      approvals: Array<{ id: string; turnId: string }>;
    };
    assert.equal(
      listed.approvals.some((a) => a.id === a1.id),
      false,
      "superseded approval removed from list",
    );
  } finally {
    await cleanup();
  }
});

test("supersede drains blocked turn (approval waiter denied)", async () => {
  const { daemon, cleanup } = await boot();
  try {
    await daemon.accounts.create({ accountId: "bob", displayName: "Bob" });
    const sessionId = (
      await daemon.turns.sessions.open({ accountId: "bob", title: "t" })
    ).sessionId;
    const args = { cmd: "echo wait" };
    await daemon.turns.sendMessage({
      accountId: "bob",
      sessionId,
      text: "block",
      callerKind: "loopback-owner",
      plannedTools: [{ tool: "exec", args, summary: "block" }],
      completionText: "x",
    });
    await waitForApproval(daemon, "bob");
    await daemon.turns.sendMessage({
      accountId: "bob",
      sessionId,
      text: "replace",
      callerKind: "loopback-owner",
      plannedTools: [],
      completionText: "y",
    });
    await daemon.turns.drainForTests(6_000);
    await flushLoop(5);
  } finally {
    await cleanup();
  }
});