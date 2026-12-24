import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { isolatedMigrationSql } from "./sql-isolated-migrations.mjs";

const { PGlite } = await import(
  process.env.PGLITE_MODULE || "@electric-sql/pglite"
);
const db = new PGlite();
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(
      id uuid primary key, raw_user_meta_data jsonb default '{}', email text,
      email_confirmed_at timestamptz, phone text, phone_confirmed_at timestamptz, is_anonymous boolean default false
    );
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
    grant usage on schema auth to authenticated, anon, service_role;
    grant execute on function auth.uid() to authenticated, anon, service_role;
    create schema storage;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
  `);
  const dir = new URL("../supabase/migrations/", import.meta.url);
  let previousJobs;
  for (const name of (await readdir(dir))
    .filter((n) => n.endsWith(".sql"))
    .sort()) {
    if (name.endsWith("_operational_reminders_schedule.sql"))
      previousJobs = (
        await db.query("select to_jsonb(j)v from cron.job j order by jobname")
      ).rows;
    const migration = await isolatedMigrationSql(
      db,
      name,
      await readFile(new URL(name, dir), "utf8"),
    );
    await db.exec(
      migration.replace(
        "create extension if not exists pgcrypto;",
        "-- stub for isolated test",
      ),
    );
  }
 let checks = 0;
 const eq = (a, b) => { assert.deepEqual(a, b); checks++; };
 const q = async (sql, p = []) => (await db.query(sql, p)).rows;
 const one = async (sql, p = []) => (await q(sql, p))[0].v;
 const refused = async (code, work) => { await assert.rejects(work, (error) => error.code === code); checks++; };
 const [user, other] = [crypto.randomUUID(), crypto.randomUUID()], [session, second, foreign] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
 for (const id of [user, other]) {
  await q("insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values($1,$2,now(),'{\"role\":\"client\",\"full_name\":\"Test\"}')", [id, `${id}@example.test`]);
  await q("insert into public.notification_preferences(user_id,push_enabled) values($1,$2)", [id, id === user]);
 }
 for (const [id, owner] of [[session, user], [second, user], [foreign, other]]) await q("insert into auth.sessions(id,user_id) values($1,$2)", [id, owner]);
 const token = (name) => `ExponentPushToken[${name.padEnd(12, "0")}]`;
 const enroll = (actor, sid, action, value = null) => one("select public.native_push_enrollment($1,$2,$3,$4,$5) v", [actor, sid, action, value, value && "ios"]);
 const notify = (recipient = user) => one("insert into public.notifications(recipient_id,kind,title,body,dedupe_key) values($1,'message_received','Private title','Private body',$2) returning id v", [recipient, crypto.randomUUID()]);
 const claim = () => one("select public.claim_native_push() v");
 const finish = (l, outcome) => one("select public.finish_native_push($1,$2,$3,$4) v", [l.id, l.lease_token, outcome, l.token]);
 const status = (id) => one("select status v from notification_delivery_private.outbox where notification_id=$1 and channel='push'", [id]);
 const devices = () => one("select count(*)::int v from notification_delivery_private.native_push_enrollments");

 // API roles reach neither the table nor the commands.
 for (const role of ["anon", "authenticated"]) {
  await db.exec(`set role ${role}`);
  await refused("42501", () => enroll(user, session, "read"));
  await refused("42501", claim);
  await refused("42501", devices);
  await db.exec("reset role");
 }
 // Gate closed, then foreign session, then missing opt-in.
 await refused("42501", () => enroll(user, session, "register", token("a")));
 await db.exec("update notification_delivery_private.control set enabled=true");
 await refused("42501", () => enroll(user, foreign, "register", token("a")));
 await refused("42501", () => enroll(other, foreign, "register", token("a")));
 await refused("23514", () => enroll(user, session, "register", "https://foreign.example"));
 eq(await enroll(user, session, "register", token("a")), { opted_in: true, dispatch_enabled: true, device: "current" });
 eq((await enroll(user, second, "read")).device, "other");

 // One attempt, returned only once, and only the device token leaves the base.
 const first = await notify(), lease = await claim();
 eq(Object.keys(lease).sort(), ["id", "lease_token", "token"]);
 eq(lease.token, token("a"));
 eq(await claim(), null);
 eq(await finish({ ...lease, lease_token: crypto.randomUUID() }, "accepted"), false);
 eq(await finish(lease, "accepted"), true);
 eq(await status(first), "accepted");
 eq(await claim(), null);

 // Read, too old, or opted out since: cancelled without a send.
 const read = await notify();
 await q("update public.notifications set read_at=now() where id=$1", [read]);
 eq(await claim(), { skipped: true });
 eq(await status(read), "cancelled");
 const old = await notify();
 await q("update notification_delivery_private.outbox set created_at=now()-interval '6 minutes' where notification_id=$1", [old]);
 await q("update notification_delivery_private.native_push_enrollments set enrolled_at=now()-interval '1 day'");
 eq(await claim(), { skipped: true });
 eq(await status(old), "cancelled");

 // Interrupted send: uncertain, never replayed.
 const lost = await notify();
 eq((await claim()).token, token("a"));
 await q("update notification_delivery_private.outbox set lease_until=now()-interval '1 second' where notification_id=$1", [lost]);
 eq(await claim(), { skipped: true });
 eq(await status(lost), "uncertain");

 // Browser and device replace each other; the browser queue never takes a device row.
 const scope = "a".repeat(64);
 await notify();
 eq(await one("select public.claim_web_push($1) v", [scope]), null);
 eq((await finish(await claim(), "accepted")), true);
 await q("select public.web_push_enrollment($1,$2,$3,'register',0,$4,$5,$6)", [user, session, scope, "https://updates.push.services.mozilla.com/wpush/v2/x", "A".repeat(87), "A".repeat(22)]);
 eq(await devices(), 0);
 await enroll(user, session, "register", token("b"));
 eq(await one("select count(*)::int v from notification_delivery_private.push_enrollments where session_id is not null"), 0);

 // A shared phone follows the signed-in account; an unregistered device is forgotten.
 await q("update public.notification_preferences set push_enabled=true where user_id=$1", [other]);
 await enroll(other, foreign, "register", token("b"));
 eq((await enroll(user, session, "read")).device, "none");
 await notify(other);
 eq(await finish(await claim(), "expired"), true);
 eq(await devices(), 0);

 // Opt-out, removal and sign-out all delete the device.
 await enroll(user, session, "register", token("c"));
 await q("update public.notification_preferences set push_enabled=false where user_id=$1", [user]);
 eq(await devices(), 0);
 await q("update public.notification_preferences set push_enabled=true where user_id=$1", [user]);
 await enroll(user, session, "register", token("c"));
 eq((await enroll(user, second, "remove")).device, "other");
 eq((await enroll(user, session, "remove")).device, "none");
 await enroll(user, session, "register", token("c"));
 await q("delete from auth.sessions where id=$1", [session]);
 eq(await devices(), 0);
 console.log(`PASS native push enrollment, single attempt, exclusivity and revocation (${checks} checks)`);
} finally {
 await db.close();
}
