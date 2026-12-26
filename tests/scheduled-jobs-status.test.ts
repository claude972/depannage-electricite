import test from "node:test";
import assert from "node:assert/strict";
import { scheduledJobsCheck, type ScheduledJob } from "../lib/features/platform-operations/scheduled-jobs";

const job = (name: string, over: Partial<ScheduledJob> = {}): ScheduledJob => ({ name, schedule: "* * * * *", active: true, last_status: "succeeded", last_end: "2026-12-26T10:00:00Z", last_message: null, ...over });
const all = ["depannage_operational_reminders_v1", "depannage_personal_payment_reminders_v1", "depannage_appointment_reminders_v1", "depannage_tracking_retention_v1", "depannage_daily_purge_v1"];
test("scheduled jobs: active jobs are reported fine, a stopped or failing reminder is named", () => {
  assert.equal(scheduledJobsCheck(all.map(name => job(name))).state, "ok");
  // The external dispatch may stay closed without any alert.
  assert.equal(scheduledJobsCheck([...all.map(name => job(name)), job("depannage_external_notification_dispatch_v1", { active: false })]).state, "ok");
  const stopped = scheduledJobsCheck(all.map(name => job(name, { active: name !== "depannage_operational_reminders_v1" })));
  assert.equal(stopped.state, "error");
  assert.match(stopped.detail, /à l’arrêt : rappels d’échéance\./);
  const missing = scheduledJobsCheck(all.slice(1).map(name => job(name)));
  assert.match(missing.detail, /rappels d’échéance/);
  const failed = scheduledJobsCheck(all.map(name => job(name, name === "depannage_daily_purge_v1" ? { last_status: "failed" } : {})));
  assert.deepEqual([failed.state, failed.detail], ["error", "Dernier passage en échec : nettoyage quotidien."]);
  assert.equal(scheduledJobsCheck(null).state, "unknown");
});
