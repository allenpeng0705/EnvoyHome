// §7.4 — attended NL delete/pause/rename without schedule-tool + approval (2026-12-17).

import type { SessionMeta } from "../sessions.js";
import type { ScheduleJob } from "./types.js";
import { describeScheduleSpec } from "./chat-card.js";

export type ScheduleMutationPlan =
  | { kind: "remove"; jobId: string; display: string }
  | { kind: "enable"; jobId: string; enabled: boolean; display: string }
  | { kind: "rename"; jobId: string; newName: string; display: string };

export interface ScheduleMutationConsent {
  action: "remove" | "enable" | "rename";
  jobId: string;
  enabled?: boolean;
  name?: string;
  at: string;
}

const CONSENT_TTL_MS = 120_000;

function userJobs(jobs: readonly ScheduleJob[]): ScheduleJob[] {
  return jobs.filter((j) => j.payload.kind !== "system");
}

function jobDisplay(job: ScheduleJob): string {
  return `${job.name} (${describeScheduleSpec(job.spec)})`;
}

function matchJob(text: string, jobs: ScheduleJob[]): ScheduleJob | undefined {
  if (jobs.length === 0) return undefined;
  if (jobs.length === 1) return jobs[0];
  const lower = text.toLowerCase();
  const hits = jobs.filter(
    (j) =>
      lower.includes(j.name.toLowerCase()) ||
      lower.includes(j.id.toLowerCase()) ||
      lower.includes(describeScheduleSpec(j.spec).toLowerCase()),
  );
  if (hits.length === 1) return hits[0];
  return undefined;
}

function parseRemove(text: string): boolean {
  const t = text.trim();
  if (t.length > 120) return false;
  return (
    /\b(delete|remove|cancel|drop)\b.*\b(reminder|schedule|job|alarm)\b/i.test(t) ||
    /\b(reminder|schedule|job)\b.*\b(delete|remove|cancel)\b/i.test(t) ||
    /\bstop\b.*\b(reminder|schedule|job|alarm)\b/i.test(t) ||
    /(删除|删掉|取消|移除).*(提醒|日程|闹钟)/.test(t) ||
    /(提醒|日程).*(删除|删掉|取消|移除)/.test(t) ||
    /\b(stop reminding|don't remind)\b/i.test(t)
  );
}

function parseEnable(text: string): boolean | undefined {
  const t = text.trim();
  if (t.length > 120) return undefined;
  if (
    /\b(pause|disable|turn off)\b.*\b(reminder|schedule|job)\b/i.test(t) ||
    /(暂停|禁用|关闭|关掉).*(提醒|日程)/.test(t)
  ) {
    return false;
  }
  if (
    /\b(resume|enable|turn on|unpause|restart)\b.*\b(reminder|schedule|job)\b/i.test(t) ||
    /(恢复|启用|打开).*(提醒|日程)/.test(t)
  ) {
    return true;
  }
  return undefined;
}

function parseRename(text: string): string | undefined {
  const t = text.trim();
  const en = t.match(/\brename\b(?:\s+it)?\s+to\s+(.+)/i);
  if (en?.[1]) return en[1].trim().slice(0, 120);
  const zh = t.match(/改名为\s*(.+)/);
  if (zh?.[1]) return zh[1].trim().replace(/[。.!！?？]+$/g, "").slice(0, 120);
  return undefined;
}

/** Fail closed when intent or job match is ambiguous. */
export function planScheduleMutation(
  text: string,
  jobs: readonly ScheduleJob[],
): ScheduleMutationPlan | null {
  const candidates = userJobs(jobs);
  if (candidates.length === 0) return null;
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 200) return null;

  if (parseRemove(trimmed)) {
    const job = matchJob(trimmed, candidates);
    if (!job) return null;
    return { kind: "remove", jobId: job.id, display: jobDisplay(job) };
  }

  const enabled = parseEnable(trimmed);
  if (enabled !== undefined) {
    const job = matchJob(trimmed, candidates);
    if (!job) return null;
    return { kind: "enable", jobId: job.id, enabled, display: jobDisplay(job) };
  }

  const newName = parseRename(trimmed);
  if (newName) {
    const job = matchJob(trimmed, candidates);
    if (!job) return null;
    return { kind: "rename", jobId: job.id, newName, display: jobDisplay(job) };
  }

  return null;
}

export function scheduleMutationConsented(
  meta: SessionMeta | undefined,
  args: Record<string, unknown>,
): boolean {
  const consent = meta?.scheduleMutationConsent;
  if (!consent) return false;
  if (Date.now() - Date.parse(consent.at) > CONSENT_TTL_MS) return false;
  const action =
    typeof args.action === "string" ? args.action.trim().toLowerCase() : "";
  const jobId = typeof args.jobId === "string" ? args.jobId.trim() : "";
  if (!jobId || jobId !== consent.jobId) return false;
  if (action === "remove" && consent.action === "remove") return true;
  if (action === "rename" && consent.action === "rename") {
    const name = typeof args.name === "string" ? args.name.trim() : "";
    return !!name && consent.name === name;
  }
  if (action === "enable" && consent.action === "enable") {
    return typeof args.enabled === "boolean" && args.enabled === consent.enabled;
  }
  return false;
}

export function mutationConsentFromPlan(plan: ScheduleMutationPlan): ScheduleMutationConsent {
  const base = { jobId: plan.jobId, at: new Date().toISOString() };
  if (plan.kind === "remove") return { ...base, action: "remove" };
  if (plan.kind === "enable") {
    return { ...base, action: "enable", enabled: plan.enabled };
  }
  return { ...base, action: "rename", name: plan.newName };
}