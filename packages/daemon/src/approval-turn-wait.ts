// Park a turn on `home.answerApproval` until allow/deny or TTL (Design §4.4).

import type { PendingApproval } from "@envoyhome/harness-host";

export type ApprovalWaiterMap = Map<string, (d: "allow" | "deny") => void>;

/** Matches ApprovalStore default TTL (§4.4). */
const APPROVAL_TTL_MS = 600_000;

/**
 * Register a waiter for one pending approval. Resolves on answer RPC or TTL expiry (deny).
 * The waiter is registered synchronously so a fast Allow cannot race registration.
 */
export function waitForApprovalAnswer(
  approvalWaiters: ApprovalWaiterMap,
  findApprovalById: (id: string) => Promise<PendingApproval | undefined>,
  approvalId: string,
): Promise<"allow" | "deny"> {
  return new Promise<"allow" | "deny">((resolve) => {
    let settled = false;
    const finish = (decision: "allow" | "deny") => {
      if (settled) return;
      settled = true;
      approvalWaiters.delete(approvalId);
      resolve(decision);
    };
    approvalWaiters.set(approvalId, finish);
    void findApprovalById(approvalId).then((row) => {
      if (settled) return;
      const ttlMs = row
        ? Math.max(0, Date.parse(row.expiresAt) - Date.now())
        : APPROVAL_TTL_MS;
      setTimeout(() => finish("deny"), ttlMs);
    });
  });
}