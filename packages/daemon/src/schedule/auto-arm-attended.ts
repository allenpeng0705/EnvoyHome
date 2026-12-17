// §7.4 (2026-12-17) — clear WHEN in attended chat arms without a second Confirm card.

import type { SessionStore } from "../sessions.js";
import type { TurnOrigin } from "@envoyhome/harness-host";
import type { ScheduleService } from "./service.js";

export async function autoArmScheduleProposalAttended(opts: {
  schedules: ScheduleService;
  sessions: SessionStore;
  accountId: string;
  sessionId: string;
  origin: TurnOrigin;
  proposalId: string;
}): Promise<{ armed: true; jobId: string } | { armed: false }> {
  if (opts.origin !== "attended") return { armed: false };
  const id = opts.proposalId.trim();
  if (!id) return { armed: false };
  if (!opts.schedules.store.getProposal(id)) return { armed: false };
  try {
    const job = await opts.schedules.confirmProposal(opts.accountId, id);
    await opts.sessions.patchMeta(opts.accountId, opts.sessionId, {
      pendingScheduleConfirm: null,
    });
    return { armed: true, jobId: job.id };
  } catch {
    return { armed: false };
  }
}