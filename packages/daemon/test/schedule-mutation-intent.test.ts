import { test } from "node:test";
import assert from "node:assert/strict";
import {
  planScheduleMutation,
  scheduleMutationConsented,
  mutationConsentFromPlan,
} from "../dist/schedule/mutation-intent.js";
import type { ScheduleJob } from "../dist/schedule/types.js";

const job: ScheduleJob = {
  id: "job-1",
  accountId: "alice",
  enabled: true,
  name: "Stretch",
  spec: { kind: "at", whenInstant: "2026-10-10T01:00:00.000Z", timeZone: "UTC" },
  payload: { kind: "notify", message: "Stretch" },
  missPolicy: "skip",
  nextRunAt: "2026-10-10T01:00:00.000Z",
  lastRunAt: null,
  lastStatus: null,
  lastError: null,
  consecutiveErrors: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  source: "user",
};

test("planScheduleMutation remove with single job", () => {
  const plan = planScheduleMutation("delete this reminder", [job]);
  assert.equal(plan?.kind, "remove");
  assert.equal(plan?.jobId, "job-1");
});

test("stop the reminder is remove not pause when one job", () => {
  const plan = planScheduleMutation("stop the reminder", [job]);
  assert.equal(plan?.kind, "remove");
});

test("planScheduleMutation ambiguous with two jobs", () => {
  const job2 = { ...job, id: "job-2", name: "Water" };
  assert.equal(planScheduleMutation("delete this reminder", [job, job2]), null);
});

test("planScheduleMutation pause with single job", () => {
  const plan = planScheduleMutation("pause this reminder", [job]);
  assert.equal(plan?.kind, "enable");
  assert.equal(plan?.enabled, false);
});

test("scheduleMutationConsented rejects stale consent", () => {
  const consent = mutationConsentFromPlan({
    kind: "remove",
    jobId: "job-1",
    display: "x",
  });
  consent.at = new Date(Date.now() - 130_000).toISOString();
  assert.equal(
    scheduleMutationConsented({ scheduleMutationConsent: consent }, { action: "remove", jobId: "job-1" }),
    false,
  );
});

test("scheduleMutationConsented rejects enable flag mismatch", () => {
  const consent = mutationConsentFromPlan({
    kind: "enable",
    jobId: "job-1",
    enabled: true,
    display: "x",
  });
  assert.equal(
    scheduleMutationConsented(
      { scheduleMutationConsent: consent },
      { action: "enable", jobId: "job-1", enabled: false },
    ),
    false,
  );
});

test("scheduleMutationConsented matches recent NL remove", () => {
  const plan = planScheduleMutation("cancel the reminder", [job]);
  assert.ok(plan && plan.kind === "remove");
  const consent = mutationConsentFromPlan(plan);
  assert.equal(
    scheduleMutationConsented({ scheduleMutationConsent: consent }, { action: "remove", jobId: "job-1" }),
    true,
  );
});