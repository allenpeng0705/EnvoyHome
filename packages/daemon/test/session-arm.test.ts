import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homePaths } from "../dist/home-paths.js";
import { SessionStore } from "../dist/sessions.js";
import {
  isScheduleProposalArmed,
  recordScheduleArm,
} from "../dist/schedule/session-arm.js";

test("recordScheduleArm and isScheduleProposalArmed", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-session-arm-"));
  const sessions = new SessionStore(homePaths(root));
  try {
    const session = await sessions.open({ accountId: "alice", title: "t" });
    assert.equal(isScheduleProposalArmed(undefined, "p1"), false);
    await recordScheduleArm(sessions, "alice", session.sessionId, "p1", "job-a");
    const meta = await sessions.get("alice", session.sessionId);
    assert.equal(isScheduleProposalArmed(meta, "p1"), true);
    assert.equal(isScheduleProposalArmed(meta, "p2"), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("recordScheduleArm prunes beyond 32 entries", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-session-arm-prune-"));
  const sessions = new SessionStore(homePaths(root));
  try {
    const session = await sessions.open({ accountId: "alice", title: "t" });
    const base = Date.now();
    for (let i = 0; i < 35; i += 1) {
      await recordScheduleArm(
        sessions,
        "alice",
        session.sessionId,
        `prop-${String(i).padStart(3, "0")}`,
        `job-${i}`,
      );
      await new Promise((r) => setTimeout(r, 2));
    }
    const meta = await sessions.get("alice", session.sessionId);
    const keys = Object.keys(meta?.scheduleArmedProposals ?? {});
    assert.ok(keys.length <= 32);
    assert.equal(isScheduleProposalArmed(meta, "prop-000"), false);
    assert.equal(isScheduleProposalArmed(meta, "prop-034"), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});