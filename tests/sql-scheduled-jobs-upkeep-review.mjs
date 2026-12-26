// Scheduled jobs upkeep (2026-12-26): safe and repeatable activation of the two in-app reminder
// jobs, their status for the administration, technical purge, and a personal-data purge that deletes
// nothing until a retention period is set. pg_cron is the explicit STUB of the isolated harness
// (metadata only, no worker); cron.alter_job and cron.job_run_details are added to it here.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { freshDatabase } from "./phase2-lot-a-http-harness.mjs";

const db = await freshDatabase();
const one = async (query, args = []) => (await db.query(query, args)).rows[0];
const jobs = async () => Object.fromEntries((await db.query("select jobname,active from cron.job order by jobname")).rows.map(r => [r.jobname, r.active]));
const asService = async query => db.transaction(async tx => { await tx.exec("set local role service_role"); return (await tx.query(query)).rows[0]?.v; });
try {
  // As migrated: reminders and external dispatch inactive, the daily purge installed and active.
  const initial = await jobs();
  assert.equal(initial.depannage_operational_reminders_v1, false);
  assert.equal(initial.depannage_personal_payment_reminders_v1, false);
  assert.equal(initial.depannage_external_notification_dispatch_v1, false);
  assert.equal(initial.depannage_daily_purge_v1, true);
  assert.deepEqual(await one("select schedule,command from cron.job where jobname='depannage_daily_purge_v1'"), { schedule: "17 7 * * *", command: "select public.run_daily_purge();" });
  for (const fn of ["activate_internal_reminder_jobs()", "purge_technical_history()", "purge_expired_personal_data()", "run_daily_purge()"])
    for (const role of ["anon", "authenticated", "service_role"]) assert.equal((await one(`select has_function_privilege($1,'public.${fn}','execute') v`, [role])).v, false, `${fn} ${role}`);
  for (const [role, allowed] of [["anon", false], ["authenticated", false], ["service_role", true]])
    assert.equal((await one("select has_function_privilege($1,'public.scheduled_jobs_status()','execute') v", [role])).v, allowed);

  // Without cron.alter_job nothing is changed and the reason is explicit.
  await assert.rejects(db.query("select public.activate_internal_reminder_jobs()"), /cron\.alter_job is missing/);
  assert.deepEqual(await jobs(), initial);
  await db.exec(`create function cron.alter_job(job_id bigint,schedule text default null,command text default null,database text default null,username text default null,active boolean default null)
    returns void language sql as $$ update cron.job j set active=coalesce(alter_job.active,j.active) where j.jobid=job_id $$;`);
  const first = (await one("select public.activate_internal_reminder_jobs() v")).v;
  assert.deepEqual(first, [{ name: "depannage_operational_reminders_v1", active: true, changed: true }, { name: "depannage_personal_payment_reminders_v1", active: true, changed: true }]);
  const second = (await one("select public.activate_internal_reminder_jobs() v")).v;
  assert.deepEqual(second.map(j => j.changed), [false, false], "repeatable: a second run changes nothing");
  assert.deepEqual(await jobs(), { ...initial, depannage_operational_reminders_v1: true, depannage_personal_payment_reminders_v1: true });
  assert.equal((await jobs()).depannage_external_notification_dispatch_v1, false, "external dispatch stays closed");
  // A job whose command is not the reviewed one is never activated.
  await db.query("update cron.job set active=false,command='select 1;' where jobname='depannage_operational_reminders_v1'");
  await assert.rejects(db.query("select public.activate_internal_reminder_jobs()"), /not found as reviewed \(1 of 2\)/);
  assert.equal((await jobs()).depannage_operational_reminders_v1, false);
  await db.query("update cron.job set command='select public.emit_due_operational_reminders(100);' where jobname='depannage_operational_reminders_v1'");
  await db.query("select public.activate_internal_reminder_jobs()");
  console.log("PASS: the two in-app reminder jobs are activated once, repeatably, only as reviewed; external dispatch untouched");

  // Status for the administration, with and without run history.
  let status = await asService("select public.scheduled_jobs_status() v");
  assert.deepEqual(status.find(j => j.name === "depannage_operational_reminders_v1"), { name: "depannage_operational_reminders_v1", schedule: "* * * * *", active: true, last_status: null, last_end: null, last_message: null });
  await db.exec(`create table cron.job_run_details(jobid bigint,runid bigint generated always as identity primary key,status text,return_message text,start_time timestamptz,end_time timestamptz);
    insert into cron.job_run_details(jobid,status,return_message,start_time,end_time)
     select jobid,'succeeded','1 row',now()-interval '20 days',now()-interval '20 days' from cron.job where jobname='depannage_operational_reminders_v1';
    insert into cron.job_run_details(jobid,status,return_message,start_time,end_time)
     select jobid,'failed','ERROR: essai',now()-interval '1 hour',now()-interval '1 hour' from cron.job where jobname='depannage_operational_reminders_v1';`);
  status = await asService("select public.scheduled_jobs_status() v");
  const reminders = status.find(j => j.name === "depannage_operational_reminders_v1");
  assert.deepEqual([reminders.last_status, reminders.last_message], ["failed", "ERROR: essai"]);
  assert.equal(status.every(j => j.name.startsWith("depannage_")), true);
  console.log("PASS: scheduled_jobs_status reports each application job with its last result, to the service role only");

  // Technical purge: old scheduler runs and old counters go, recent ones stay.
  const user = randomUUID();
  await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())", [user, `${user}@example.test`, JSON.stringify({ full_name: "Essai", role: "client" })]);
  await db.query("insert into public.action_limits(actor_id,action,window_start,count) values($1,'essai',now()-interval '3 days',1),($1,'essai',date_trunc('minute',now()),1)", [user]);
  // Personal data: with no retention period nothing is deleted.
  await db.query("insert into public.notifications(recipient_id,kind,title,body,dedupe_key,created_at) values($1,'message_received','Ancien','Ancien message','essai:1',now()-interval '400 days'),($1,'message_received','Récent','Message récent','essai:2',now())", [user]);
  await db.query("insert into public.public_callback_requests(request_id,phone,reason,version,created_at,closed_at) values($1,'+596696000000','other',2,now()-interval '400 days',now()-interval '399 days'),($2,'+596696000001','other',1,now()-interval '400 days',null)", [randomUUID(), randomUUID()]);
  const ran = (await one("select public.run_daily_purge() v")).v;
  assert.deepEqual(ran, { technical: { action_limits: 1, job_run_details: 1, history: "purged" }, personal: {} });
  assert.equal((await one("select count(*)::int n from public.action_limits where actor_id=$1", [user])).n, 1);
  assert.equal((await one("select count(*)::int n from cron.job_run_details")).n, 1);
  assert.equal((await one("select count(*)::int n from public.notifications where recipient_id=$1", [user])).n, 2);
  assert.equal((await one("select count(*)::int n from public.public_callback_requests")).n, 2);
  // A category without a period (null) is kept too.
  await db.query("insert into public.data_retention_settings(category,retention_days) values('notifications',null)");
  assert.deepEqual((await one("select public.purge_expired_personal_data() v")).v, {});
  assert.equal((await one("select count(*)::int n from public.notifications where recipient_id=$1", [user])).n, 2);
  // Once the owner sets a period, only what is older goes; an open callback request is never purged.
  await db.query("update public.data_retention_settings set retention_days=365 where category='notifications'");
  await db.query("insert into public.data_retention_settings(category,retention_days) values('closed_callback_requests',180)");
  assert.deepEqual((await one("select public.purge_expired_personal_data() v")).v, { notifications: 1, closed_callback_requests: 1 });
  assert.deepEqual((await db.query("select title from public.notifications where recipient_id=$1", [user])).rows, [{ title: "Récent" }]);
  assert.deepEqual((await db.query("select version from public.public_callback_requests")).rows, [{ version: 1 }]);
  await assert.rejects(db.query("insert into public.data_retention_settings(category,retention_days) values('messages',30)"), /check/);
  for (const role of ["anon", "authenticated"]) assert.equal((await one("select has_table_privilege($1,'public.data_retention_settings','select,insert,update,delete') v", [role])).v, false);
  console.log("PASS: technical history is purged daily; personal data is purged only for a category whose period is set");
} finally { await db.close(); }
