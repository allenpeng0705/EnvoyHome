// Design §4.4 — turn parks until answer or approval TTL (deny).

import { test } from "node:test";
import assert from "node:assert/strict";
import type { PendingApproval } from "@envoyhome/harness-host";
import { waitForApprovalAnswer } from "../dist/approval-turn-wait.js";

function stubApproval(id: string, ttlMs: number): PendingApproval {
  const now = Date.now();
  return {
    id,
    accountId: "alice",
    agentId: "default",
    turnId: "turn-1",
    tool: "exec",
    argsDigest: "sha256:00",
    risk: "exec",
    origin: "attended",
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlMs).toISOString(),
  };
}

test("waitForApprovalAnswer resolves allow when waiter invoked", async () => {
  const waiters = new Map<string, (d: "allow" | "deny") => void>();
  const id = "ap-allow";
  const decision = waitForApprovalAnswer(
    waiters,
    async () => stubApproval(id, 60_000),
    id,
  );
  const finish = waiters.get(id);
  assert.ok(finish);
  finish!("allow");
  assert.equal(await decision, "allow");
  assert.equal(waiters.has(id), false);
});

test("waitForApprovalAnswer TTL resolves deny when unanswered", async () => {
  const waiters = new Map<string, (d: "allow" | "deny") => void>();
  const id = "ap-ttl";
  const decision = waitForApprovalAnswer(
    waiters,
    async () => stubApproval(id, 40),
    id,
  );
  assert.equal(await decision, "deny");
});

test("waitForApprovalAnswer allow wins when answer races approval row load", async () => {
  const waiters = new Map<string, (d: "allow" | "deny") => void>();
  const id = "ap-race";
  let resolveFind!: (row: PendingApproval | undefined) => void;
  const findPromise = new Promise<PendingApproval | undefined>((resolve) => {
    resolveFind = resolve;
  });
  const decision = waitForApprovalAnswer(waiters, () => findPromise, id);
  waiters.get(id)!("allow");
  resolveFind(undefined);
  assert.equal(await decision, "allow");
  assert.equal(waiters.has(id), false);
});

test("TTL deny is ignored after allow (no double settle)", async () => {
  const waiters = new Map<string, (d: "allow" | "deny") => void>();
  const id = "ap-once";
  const decision = waitForApprovalAnswer(
    waiters,
    async () => stubApproval(id, 30),
    id,
  );
  waiters.get(id)!("allow");
  assert.equal(await decision, "allow");
  await new Promise((r) => setTimeout(r, 50));
});