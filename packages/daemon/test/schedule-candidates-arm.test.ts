// V-UX-12 / §7.4 — schedule_candidates pick arms without a second Confirm card.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flushLoop, __resetActiveXForTests } from "@envoyhome/test-utils";
import { startDaemon } from "../dist/index.js";
import { isScheduleProposalArmed } from "../dist/schedule/session-arm.js";

test("schedule_candidates answerChoice confirms proposal immediately", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "eh-sched-cand-"));
  const daemon = await startDaemon({
    config: { stateDir, wsPort: 0, httpPort: 0, hatchApiKey: "k" },
    packageVersion: "0.0.0-test",
  });
  try {
    await daemon.accounts.create({
      accountId: "alice",
      displayName: "Alice",
      timeZone: "Asia/Shanghai",
    });
    await daemon.schedules.watchAccount("alice");
    const session = await daemon.turns.sessions.open({
      accountId: "alice",
      title: "chat",
    });
    const choice = await daemon.turns.createChoiceAndEmit({
      accountId: "alice",
      sessionId: session.sessionId,
      turnId: "turn-test",
      question: "Pick a time",
      options: [{ id: "0", label: "Tomorrow 9:00 AM" }],
      selection: "one",
      purpose: "schedule_candidates",
      detail: "remind me tomorrow at 9am to stretch",
    });

    const beforeJobs = await daemon.schedules.store.listJobs("alice");
    const ans = await daemon.turns.answerChoice({
      accountId: "alice",
      id: choice.id,
      optionId: "0",
    });
    assert.equal(ans.ok, true);
    assert.equal(ans.armed, true);
    assert.equal(typeof ans.jobId, "string");
    assert.equal(ans.proposed, undefined);

    const afterJobs = await daemon.schedules.store.listJobs("alice");
    assert.equal(afterJobs.length, beforeJobs.length + 1);

    const meta = await daemon.turns.sessions.get("alice", session.sessionId);
    assert.equal(meta?.pendingScheduleConfirm, undefined);
    const armedKeys = Object.keys(meta?.scheduleArmedProposals ?? {});
    assert.ok(armedKeys.length >= 1);
    assert.ok(armedKeys.some((k) => isScheduleProposalArmed(meta, k)));
  } finally {
    __resetActiveXForTests();
    await flushLoop();
    await daemon.stop();
    await rm(stateDir, { recursive: true, force: true });
  }
});