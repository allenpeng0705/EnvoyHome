import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homePaths } from "../dist/home-paths.js";
import { ScheduleService } from "../dist/schedule/service.js";
import { SessionStore } from "../dist/sessions.js";
import { autoArmScheduleProposalAttended } from "../dist/schedule/auto-arm-attended.js";

test("autoArmScheduleProposalAttended arms clear proposal", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-sched-auto-"));
  const clock = { now: new Date("2026-10-09T06:00:00.000Z") };
  const schedules = new ScheduleService({
    paths: homePaths(stateDir),
    now: () => clock.now,
    defaultTimeZone: "Asia/Shanghai",
  });
  const sessions = new SessionStore(homePaths(stateDir));
  try {
    await schedules.watchAccount("alice");
    const session = await sessions.open({ accountId: "alice", title: "chat" });
    const proposal = await schedules.proposeFromText(
      "alice",
      "remind me tomorrow at 9am to stretch",
      undefined,
      { sessionId: session.sessionId },
    );
    assert.ok(!("error" in proposal));
    const before = await schedules.store.listJobs("alice");
    const result = await autoArmScheduleProposalAttended({
      schedules,
      sessions,
      accountId: "alice",
      sessionId: session.sessionId,
      origin: "attended",
      proposalId: proposal.proposalId,
    });
    assert.equal(result.armed, true);
    assert.ok("jobId" in result);
    const after = await schedules.store.listJobs("alice");
    assert.equal(after.length, before.length + 1);
    const meta = await sessions.get("alice", session.sessionId);
    assert.equal(meta?.pendingScheduleConfirm, undefined);
  } finally {
    await schedules.stop();
    await rm(stateDir, { recursive: true, force: true });
  }
});

test("autoArmScheduleProposalAttended skips unattended", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-sched-auto-unatt-"));
  const schedules = new ScheduleService({
    paths: homePaths(stateDir),
    now: () => new Date("2026-10-09T06:00:00.000Z"),
    defaultTimeZone: "Asia/Shanghai",
  });
  const sessions = new SessionStore(homePaths(stateDir));
  try {
    await schedules.watchAccount("alice");
    const session = await sessions.open({ accountId: "alice", title: "chat" });
    const proposal = await schedules.proposeFromText(
      "alice",
      "tomorrow at 9am",
      undefined,
      { sessionId: session.sessionId },
    );
    assert.ok(!("error" in proposal));
    const result = await autoArmScheduleProposalAttended({
      schedules,
      sessions,
      accountId: "alice",
      sessionId: session.sessionId,
      origin: "unattended",
      proposalId: proposal.proposalId,
    });
    assert.equal(result.armed, false);
    assert.ok(schedules.store.getProposal(proposal.proposalId));
  } finally {
    await schedules.stop();
    await rm(stateDir, { recursive: true, force: true });
  }
});