import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApprovalSink, ApprovalStore } from "@envoyhome/harness-host";
import { homePaths } from "../dist/home-paths.js";
import { SessionStore } from "../dist/sessions.js";
import { isScheduleProposalArmed } from "../dist/schedule/session-arm.js";
import { recordScheduleArm } from "../dist/schedule/session-arm.js";

test("schedule confirm skips ask when proposal armed in session", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-sched-arm-ask-"));
  const store = new ApprovalStore((id) => join(root, "approvals", id));
  const sessions = new SessionStore(homePaths(root));
  try {
    const session = await sessions.open({ accountId: "alice", title: "t" });
    await recordScheduleArm(sessions, "alice", session.sessionId, "prop-1", "job-9");
    const meta = await sessions.get("alice", session.sessionId);
    assert.equal(isScheduleProposalArmed(meta, "prop-1"), true);

    let asked = 0;
    const sink = new ApprovalSink({
      store,
      policy: { origin: "attended", tool_policy: "standard", model_mode: "cloud" },
      toolPolicy: "standard",
      onApprovalNeeded: () => {
        asked += 1;
      },
      waitForAnswer: async () => "allow",
      scheduleConfirmSkipAsk: async (proposalId) =>
        isScheduleProposalArmed(await sessions.get("alice", session.sessionId), proposalId),
    });
    const decision = await sink.authorize({
      accountId: "alice",
      agentId: "default",
      turnId: "turn-1",
      tool: "schedule",
      args: { action: "confirm", proposalId: "prop-1" },
    });
    assert.equal(decision, "allowed");
    assert.equal(asked, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});