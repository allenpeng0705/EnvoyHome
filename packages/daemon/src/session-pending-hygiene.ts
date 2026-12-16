import { isOfferExpired } from "./pending-offer-ttl.js";
import { isHomeAffirmation, isHomeDenial } from "./home-intent.js";
import type { ScheduleDismissedProposal } from "./schedule/types.js";
import type { ScheduleService } from "./schedule/service.js";
import type { SessionStore } from "./sessions.js";

/**
 * After proposal expiry sweep (boot or reconcile): drop stale `pendingScheduleConfirm`
 * on every session for the account.
 */
export async function clearScheduleSessionMetaAfterExpiry(
  sessions: SessionStore,
  schedules: ScheduleService,
  accountId: string,
  dismissed: ScheduleDismissedProposal[],
  nowMs: number = Date.now(),
): Promise<void> {
  for (const row of dismissed) {
    if (row.sessionId) {
      await clearSessionSchedulePendingIfMatches(
        sessions,
        accountId,
        row.sessionId,
        row.proposalId,
      );
    }
  }
  for (const meta of await sessions.list(accountId)) {
    const pending = meta.pendingScheduleConfirm;
    if (!pending) continue;
    const missing = !schedules.store.getProposal(pending.proposalId);
    if (isOfferExpired(pending.expiresAt, nowMs, pending.createdAt) || missing) {
      await sessions.patchMeta(accountId, meta.sessionId, { pendingScheduleConfirm: null });
    }
  }
}

/** Boot + reconcile entry: sweep store, emit closed, then clear session chips. */
export async function sweepExpiredScheduleProposalsAndClearSessions(
  sessions: SessionStore,
  schedules: ScheduleService,
  accountId: string,
  nowMs: number = Date.now(),
): Promise<ScheduleDismissedProposal[]> {
  const dismissed = await schedules.sweepExpiredProposals(accountId);
  await clearScheduleSessionMetaAfterExpiry(sessions, schedules, accountId, dismissed, nowMs);
  return dismissed;
}

/** Clear session `pendingScheduleConfirm` when store/TTL says the offer is gone. */
export async function reconcilePendingScheduleConfirm(
  sessions: SessionStore,
  schedules: ScheduleService,
  accountId: string,
  sessionId: string,
  nowMs: number = Date.now(),
): Promise<void> {
  const dismissed = await schedules.sweepExpiredProposals(accountId);
  await clearScheduleSessionMetaAfterExpiry(sessions, schedules, accountId, dismissed, nowMs);

  const meta = await sessions.get(accountId, sessionId);
  const pending = meta?.pendingScheduleConfirm;
  if (!pending) return;

  if (isOfferExpired(pending.expiresAt, nowMs, pending.createdAt)) {
    if (schedules.store.getProposal(pending.proposalId)) {
      await schedules.dismissExpiredProposal(accountId, pending.proposalId);
    }
    await sessions.patchMeta(accountId, sessionId, { pendingScheduleConfirm: null });
    return;
  }

  if (!schedules.store.getProposal(pending.proposalId)) {
    await sessions.patchMeta(accountId, sessionId, { pendingScheduleConfirm: null });
  }
}

export async function clearSessionSchedulePendingIfMatches(
  sessions: SessionStore,
  accountId: string,
  sessionId: string,
  proposalId: string,
): Promise<void> {
  const meta = await sessions.get(accountId, sessionId);
  if (meta?.pendingScheduleConfirm?.proposalId !== proposalId) return;
  await sessions.patchMeta(accountId, sessionId, { pendingScheduleConfirm: null });
}

/** Expire or drop home actuation offers outside the home surface / unrelated utterances. */
export async function reconcilePendingHomeProposal(
  sessions: SessionStore,
  accountId: string,
  sessionId: string,
  input: { homeSurface: boolean; userText: string },
  nowMs: number = Date.now(),
): Promise<void> {
  const meta = await sessions.get(accountId, sessionId);
  const pending = meta?.pendingHomeProposal;
  if (!pending) return;

  if (isOfferExpired(pending.expiresAt, nowMs, pending.createdAt)) {
    await sessions.patchMeta(accountId, sessionId, { pendingHomeProposal: null });
    return;
  }

  if (input.homeSurface) return;

  const text = input.userText.trim();
  if (!text) return;
  if (isHomeAffirmation(text) || isHomeDenial(text)) return;

  await sessions.patchMeta(accountId, sessionId, { pendingHomeProposal: null });
}