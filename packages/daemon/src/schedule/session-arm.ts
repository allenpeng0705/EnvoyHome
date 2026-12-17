// §7.4 — session record of armed proposals (skip duplicate confirm approvals).

import type { SessionMeta, SessionStore } from "../sessions.js";

const MAX_ARMED = 32;

export type ScheduleArmedRecord = { jobId: string; at: string };

export function isScheduleProposalArmed(
  meta: SessionMeta | undefined,
  proposalId: string,
): boolean {
  const id = proposalId.trim();
  if (!id) return false;
  return !!meta?.scheduleArmedProposals?.[id]?.jobId;
}

export async function recordScheduleArm(
  sessions: SessionStore,
  accountId: string,
  sessionId: string | undefined,
  proposalId: string,
  jobId: string,
): Promise<void> {
  const pid = proposalId.trim();
  const jid = jobId.trim();
  if (!sessionId || !pid || !jid) return;
  const meta = await sessions.get(accountId, sessionId);
  if (!meta) return;
  const prev = meta.scheduleArmedProposals ?? {};
  const next: Record<string, ScheduleArmedRecord> = {
    ...prev,
    [pid]: { jobId: jid, at: new Date().toISOString() },
  };
  const keys = Object.keys(next);
  if (keys.length > MAX_ARMED) {
    keys
      .sort((a, b) => (next[a]!.at < next[b]!.at ? -1 : 1))
      .slice(0, keys.length - MAX_ARMED)
      .forEach((k) => delete next[k]);
  }
  await sessions.patchMeta(accountId, sessionId, { scheduleArmedProposals: next });
}