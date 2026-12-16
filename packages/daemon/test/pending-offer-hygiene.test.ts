import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { homePaths } from "../dist/home-paths.js";
import {
  PENDING_OFFER_TTL_MS,
  isOfferExpired,
  offerExpiresAt,
} from "../dist/pending-offer-ttl.js";
import { ScheduleService } from "../dist/schedule/service.js";
import {
  reconcilePendingHomeProposal,
  reconcilePendingScheduleConfirm,
} from "../dist/session-pending-hygiene.js";
import { SessionStore } from "../dist/sessions.js";

test("sweepExpiredProposals emits closed and clears session pending", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-pending-sweep-"));
  try {
    let now = new Date("2026-10-20T01:00:00.000Z");
    const paths = homePaths(root);
    const sessions = new SessionStore(paths);
    const closed: Array<{ status: string; sessionId?: string }> = [];
    const svc = new ScheduleService({
      paths,
      now: () => now,
      defaultTimeZone: "Asia/Shanghai",
      emit: (_event, payload) => {
        if (_event === "home:schedule-proposal-closed") {
          closed.push(payload as { status: string; sessionId?: string });
        }
      },
    });
    const accountId = "a1";
    const sessionId = (await sessions.open({ accountId, agentId: "default" })).sessionId;

    const proposed = await svc.proposeFromText(accountId, "明天上午8点提醒我开会", undefined, {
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

    now = new Date(Date.parse(proposed.expiresAt) + 1000);
    const dismissed = await svc.sweepExpiredProposals(accountId);
    assert.equal(dismissed.length, 1);
    assert.equal(dismissed[0]!.status, "expired");
    assert.equal(closed.length, 1);
    assert.equal(closed[0]!.status, "expired");
    assert.equal(closed[0]!.sessionId, sessionId);

    await reconcilePendingScheduleConfirm(sessions, svc, accountId, sessionId, now.getTime());
    const meta = await sessions.get(accountId, sessionId);
    assert.equal(meta?.pendingScheduleConfirm, undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reconcilePendingScheduleConfirm clears stale pointer when proposal missing", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-pending-stale-"));
  try {
    const paths = homePaths(root);
    const sessions = new SessionStore(paths);
    const svc = new ScheduleService({
      paths,
      now: () => new Date(),
      defaultTimeZone: "Asia/Shanghai",
    });
    const accountId = "a2";
    const sessionId = (await sessions.open({ accountId, agentId: "default" })).sessionId;
    await sessions.patchMeta(accountId, sessionId, {
      pendingScheduleConfirm: {
        proposalId: "gone-proposal",
        resolvedLocal: "tomorrow 9:00",
        createdAt: new Date().toISOString(),
        expiresAt: offerExpiresAt(),
      },
    });

    await reconcilePendingScheduleConfirm(sessions, svc, accountId, sessionId);
    const meta = await sessions.get(accountId, sessionId);
    assert.equal(meta?.pendingScheduleConfirm, undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("isOfferExpired falls back to createdAt when expiresAt missing (legacy session meta)", () => {
  const now = Date.now();
  const oldCreated = new Date(now - PENDING_OFFER_TTL_MS - 5_000).toISOString();
  assert.equal(isOfferExpired(undefined, now, oldCreated), true);
  const freshCreated = new Date(now - 60_000).toISOString();
  assert.equal(isOfferExpired(undefined, now, freshCreated), false);
});

test("reconcilePendingScheduleConfirm clears legacy pending without expiresAt after TTL", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-pending-legacy-sched-"));
  try {
    const paths = homePaths(root);
    const sessions = new SessionStore(paths);
    const svc = new ScheduleService({
      paths,
      now: () => new Date(),
      defaultTimeZone: "Asia/Shanghai",
    });
    const accountId = "legacy";
    const sessionId = (await sessions.open({ accountId, agentId: "default" })).sessionId;
    const createdAt = new Date(Date.now() - PENDING_OFFER_TTL_MS - 1_000).toISOString();
    await sessions.patchMeta(accountId, sessionId, {
      pendingScheduleConfirm: {
        proposalId: "phantom",
        resolvedLocal: "old",
        createdAt,
      },
    });
    await reconcilePendingScheduleConfirm(sessions, svc, accountId, sessionId);
    assert.equal((await sessions.get(accountId, sessionId))?.pendingScheduleConfirm, undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reconcilePendingHomeProposal expires and clears on non-home utterance", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-pending-home-"));
  try {
    const paths = homePaths(root);
    const sessions = new SessionStore(paths);
    const accountId = "a3";
    const sessionId = (await sessions.open({ accountId, agentId: "default" })).sessionId;

    const freshExpiry = offerExpiresAt();
    await sessions.patchMeta(accountId, sessionId, {
      pendingHomeProposal: {
        tool: "ha_call_service",
        args: { objectId: "o1", service: "light.turn_on" },
        summary: "Turn on porch",
        createdAt: new Date().toISOString(),
        expiresAt: freshExpiry,
      },
    });

    await reconcilePendingHomeProposal(sessions, accountId, sessionId, {
      homeSurface: false,
      userText: "find a good sci-fi movie",
    });
    let meta = await sessions.get(accountId, sessionId);
    assert.equal(meta?.pendingHomeProposal, undefined);

    const expiredAt = new Date(Date.now() - 1000).toISOString();
    await sessions.patchMeta(accountId, sessionId, {
      pendingHomeProposal: {
        tool: "ha_call_service",
        args: { objectId: "o1", service: "light.turn_on" },
        summary: "Turn on porch",
        createdAt: expiredAt,
        expiresAt: expiredAt,
      },
    });
    await reconcilePendingHomeProposal(sessions, accountId, sessionId, {
      homeSurface: true,
      userText: "是的",
    });
    meta = await sessions.get(accountId, sessionId);
    assert.equal(meta?.pendingHomeProposal, undefined);
    assert.ok(PENDING_OFFER_TTL_MS > 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("proposeFromText emits closed for proposals expired inline on put", async () => {
  const root = await mkdtemp(join(tmpdir(), "eh-put-sweep-emit-"));
  try {
    let now = new Date("2026-10-20T01:00:00.000Z");
    const paths = homePaths(root);
    const closed: string[] = [];
    const svc = new ScheduleService({
      paths,
      now: () => now,
      defaultTimeZone: "Asia/Shanghai",
      emit: (event, payload) => {
        if (event === "home:schedule-proposal-closed") {
          closed.push((payload as { proposalId: string }).proposalId);
        }
      },
    });
    const accountId = "emit";
    const first = await svc.proposeFromText(accountId, "明天8点喝水");
    assert.ok(!("error" in first));
    if ("error" in first) return;

    now = new Date(Date.parse(first.expiresAt) + 1_000);
    const second = await svc.proposeFromText(accountId, "明天9点喝茶");
    assert.ok(!("error" in second));
    if ("error" in second) return;
    assert.ok(closed.includes(first.proposalId));
    assert.ok(!closed.includes(second.proposalId));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});