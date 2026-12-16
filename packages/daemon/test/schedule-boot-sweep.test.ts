import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { homePaths } from "../dist/home-paths.js";
import { ScheduleService } from "../dist/schedule/service.js";
import {
  sweepExpiredScheduleProposalsAndClearSessions,
} from "../dist/session-pending-hygiene.js";
import { SessionStore } from "../dist/sessions.js";

/** Mirrors daemon boot: sweepExpiredProposals per account before watchAccount. */
test("boot-style sweep expires proposals and emits closed", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-sched-boot-sweep-"));
  try {
    let now = new Date("2026-10-20T01:00:00.000Z");
    const closed: Array<{ status: string; proposalId: string; sessionId?: string }> = [];
    const svc = new ScheduleService({
      paths: homePaths(root),
      now: () => now,
      defaultTimeZone: "Asia/Shanghai",
      emit: (event, data) => {
        if (event === "home:schedule-proposal-closed") {
          closed.push(data as { status: string; proposalId: string; sessionId?: string });
        }
      },
    });
    const accountId = "boot-user";
    const proposed = await svc.proposeFromText(accountId, "明天上午9点提醒我", undefined, {
      sessionId: "sess-boot",
    });
    assert.ok(!("error" in proposed));
    if ("error" in proposed) return;

    now = new Date(Date.parse(proposed.expiresAt) + 5_000);
    const swept = await svc.sweepExpiredProposals(accountId);
    assert.equal(swept.length, 1);
    assert.equal(swept[0]!.status, "expired");
    assert.equal(closed.length, 1);
    assert.equal(closed[0]!.status, "expired");
    assert.equal(closed[0]!.proposalId, proposed.proposalId);
    assert.equal(closed[0]!.sessionId, "sess-boot");
    assert.equal(svc.store.getProposal(proposed.proposalId), undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("boot sweep + reconcile clears stale session pendingScheduleConfirm", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-sched-boot-meta-"));
  try {
    let now = new Date("2026-10-20T02:00:00.000Z");
    const paths = homePaths(root);
    const sessions = new SessionStore(paths);
    const svc = new ScheduleService({
      paths,
      now: () => now,
      defaultTimeZone: "Asia/Shanghai",
    });
    const accountId = "meta-user";
    const sessionId = (await sessions.open({ accountId, agentId: "default" })).sessionId;

    const proposed = await svc.proposeFromText(accountId, "后天早上8点开会", undefined, {
      sessionId,
    });
    assert.ok(!("error" in proposed));
    if ("error" in proposed) return;

    await sessions.patchMeta(accountId, sessionId, {
      pendingScheduleConfirm: {
        proposalId: proposed.proposalId,
        resolvedLocal: proposed.resolvedLocal,
        createdAt: proposed.expiresAt,
        expiresAt: proposed.expiresAt,
      },
    });

    now = new Date(Date.parse(proposed.expiresAt) + 1_000);
    await sweepExpiredScheduleProposalsAndClearSessions(
      sessions,
      svc,
      accountId,
      now.getTime(),
    );

    const meta = await sessions.get(accountId, sessionId);
    assert.equal(meta?.pendingScheduleConfirm, undefined);
    const dismissed = await svc.listDismissed(accountId);
    assert.ok(dismissed.some((d) => d.proposalId === proposed.proposalId && d.status === "expired"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("boot helper clears pending on sessions without proposal.sessionId (account scan)", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-sched-boot-scan-"));
  try {
    let now = new Date("2026-10-21T08:00:00.000Z");
    const paths = homePaths(root);
    const sessions = new SessionStore(paths);
    const svc = new ScheduleService({
      paths,
      now: () => now,
      defaultTimeZone: "Asia/Shanghai",
    });
    const accountId = "scan-user";
    const sessionId = (await sessions.open({ accountId, agentId: "default" })).sessionId;

    const proposed = await svc.proposeFromText(accountId, "每周五下午5点提醒");
    assert.ok(!("error" in proposed));
    if ("error" in proposed) return;

    await sessions.patchMeta(accountId, sessionId, {
      pendingScheduleConfirm: {
        proposalId: proposed.proposalId,
        resolvedLocal: proposed.resolvedLocal,
        createdAt: proposed.expiresAt,
        expiresAt: proposed.expiresAt,
      },
    });

    now = new Date(Date.parse(proposed.expiresAt) + 2_000);
    await sweepExpiredScheduleProposalsAndClearSessions(
      sessions,
      svc,
      accountId,
      now.getTime(),
    );

    assert.equal(
      (await sessions.get(accountId, sessionId))?.pendingScheduleConfirm,
      undefined,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});