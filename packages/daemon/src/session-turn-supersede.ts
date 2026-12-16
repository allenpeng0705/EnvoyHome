// New user messages supersede in-flight turns on the same session (thin-client + channel stable chat).

import type { PendingApproval } from "@envoyhome/harness-host";
import type { PendingChoice } from "./choice-store.js";

export const SUPERSEDE_GRANTED_BY = "daemon:turn_superseded";

export type ActiveTurnSnap = {
  accountId: string;
  sessionId: string;
  approvalWaiters: Map<string, (d: "allow" | "deny") => void>;
  choiceWaiters: Map<string, (a: import("./choice-store.js").ChoiceAnswer | null | "expired") => void>;
};

export type SupersedeTurnHooks = {
  listTurnIds(sessionId: string): string[];
  getTurn(turnId: string): ActiveTurnSnap | undefined;
  cancelTurn(turnId: string): void;
  waitTurnInactive(turnId: string): Promise<void>;
  listApprovals(accountId: string): Promise<PendingApproval[]>;
  resolveApprovalDeny(row: PendingApproval): Promise<void>;
  listChoices(accountId: string, sessionId: string): Promise<PendingChoice[]>;
  resolveChoiceCanceled(row: PendingChoice): Promise<void>;
};

/**
 * Abort other active turns on this session, deny their durable approvals, and wake waiters.
 * Matches desktop/mobile `cancelTurn` before a follow-up `sendMessage`.
 */
export async function supersedeSessionTurns(
  hooks: SupersedeTurnHooks,
  accountId: string,
  sessionId: string,
): Promise<string[]> {
  const superseded: string[] = [];
  const turnIds = hooks.listTurnIds(sessionId);
  if (!turnIds.length) return superseded;

  const approvals = await hooks.listApprovals(accountId);
  const choices = await hooks.listChoices(accountId, sessionId);

  for (const turnId of turnIds) {
    const turn = hooks.getTurn(turnId);
    if (!turn || turn.accountId !== accountId) continue;

    for (const row of approvals) {
      if (row.turnId !== turnId) continue;
      const waiter = turn.approvalWaiters.get(row.id);
      if (waiter) {
        waiter("deny");
        turn.approvalWaiters.delete(row.id);
      }
      await hooks.resolveApprovalDeny(row).catch(() => undefined);
    }

    for (const row of choices) {
      if (row.turnId !== turnId) continue;
      const waiter = turn.choiceWaiters.get(row.id);
      if (waiter) {
        waiter(null);
        turn.choiceWaiters.delete(row.id);
      }
      await hooks.resolveChoiceCanceled(row).catch(() => undefined);
    }

    hooks.cancelTurn(turnId);
    superseded.push(turnId);
    await hooks.waitTurnInactive(turnId);
  }
  return superseded;
}