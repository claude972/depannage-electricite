// Notifications par e-mail avec le compte SMTP du serveur : toutes les migrations, l'ouverture jouée par
// serveur/notifications.sh, la tâche planifiée et un faux serveur d'envoi. Vault, pg_net et pg_cron simulés.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { handleEmailDispatch } from "../lib/features/notifications/external-delivery/resend.ts";
import { isolatedMigrationSql } from "./sql-isolated-migrations.mjs";
import { fakeSmtp } from "./smtp-server.ts";

const { PGlite } = await import(process.env.PGLITE_MODULE || "@electric-sql/pglite");
const db = new PGlite(), smtp = await fakeSmtp();
let checks = 0;
const eq = (a, b) => { assert.deepEqual(a, b); checks++; };
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0]?.v;
const refused = async (work, code) => { await assert.rejects(work, (e) => e.code === code); checks++; };
try {
  await db.exec(`
    create role anon; create role authenticated; create role authenticator; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, raw_user_meta_data jsonb default '{}', email text,
      email_confirmed_at timestamptz, phone text, phone_confirmed_at timestamptz, is_anonymous boolean default false);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
    grant usage on schema auth to authenticated, anon, service_role;
    grant execute on function auth.uid() to authenticated, anon, service_role;
    create schema storage;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;`);
  const dir = new URL("../supabase/migrations/", import.meta.url);
  for (const name of (await readdir(dir)).filter((n) => n.endsWith(".sql")).sort()) {
    const migration = await isolatedMigrationSql(db, name, await readFile(new URL(name, dir), "utf8"), { announce() {} });
    try { await db.exec(migration.replace("create extension if not exists pgcrypto;", "")); }
    catch (error) { error.message = `${name}: ${error.message}`; throw error; }
  }
  // Mêmes droits trop larges que sur une base neuve : l'ouverture doit les retirer.
  await db.exec(`
    create schema vault; create table vault.decrypted_secrets(name text unique, decrypted_secret text);
    grant usage on schema vault to service_role; grant select, delete on vault.decrypted_secrets to service_role;
    create schema net; grant usage on schema net to public;
    create table net.http_request_queue(id bigserial, url text, headers jsonb, body jsonb); grant all on net.http_request_queue to public;
    create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 1000)
      returns bigint language sql as $$insert into net.http_request_queue(url,headers,body) values($1,$4,$2) returning id$$;
    create or replace function cron.alter_job(job_id bigint, schedule text default null, command text default null, database text default null, username text default null, active boolean default null)
      returns void language sql as $$update cron.job set active=coalesce($6,job.active) where jobid=$1$$;`);
  const secret = "z".repeat(64), job = "depannage_external_notification_dispatch_v1";
  await q("insert into vault.decrypted_secrets values('depannage_notification_dispatch_origin','http://site:3000'),('depannage_notification_dispatch_secret',$1)", [secret]);
  const dispatch = () => one("select notification_delivery_private.dispatch_due() v");
  const calls = async () => { const rows = await q("select url,headers from net.http_request_queue order by id"); await db.exec("delete from net.http_request_queue"); return rows; };

  const user = randomUUID(), other = randomUUID();
  for (const id of [user, other]) await q("insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values($1,$2,now(),'{\"role\":\"client\",\"full_name\":\"Test\"}')", [id, `${id}@exemple.test`]);
  await q("insert into public.notification_preferences(user_id,email_enabled) values($1,true)", [user]);
  const notify = (kind = "quote_received", recipient = user) => one("insert into public.notifications(recipient_id,kind,title,body,dedupe_key) values($1,$2,'Titre privé','Texte privé 120 €',$3) returning id v", [recipient, kind, randomUUID()]);
  const row = async (id) => (await q("select status,attempts,retry_stopped from notification_delivery_private.outbox where notification_id=$1", [id]))[0];

  // Fermé par défaut : rien en file, tâche inactive, aucun appel.
  await notify();
  eq(await one("select count(*)::int v from notification_delivery_private.outbox"), 0);
  eq(await one("select active v from cron.job where jobname=$1", [job]), false);
  eq(await dispatch(), 0);

  const open = await readFile(new URL("../serveur/base/envois.sql", import.meta.url), "utf8");
  await db.exec(open); await db.exec(open); // rejouable
  eq(await one("select active v from cron.job where jobname=$1", [job]), true);
  eq(await one("select generation v from notification_delivery_private.control"), 2);
  eq(await one("select has_table_privilege('service_role','vault.decrypted_secrets','select') v"), false);
  eq(await dispatch(), 0); // droits et réglages acceptés, file vide

  const env = { SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.port), SMTP_EXPEDITEUR: "envoi@exemple.test", NOTIFICATION_DELIVERY_SECRET: secret, NEXT_PUBLIC_APP_URL: "https://site.exemple.test" };
  const rpc = { async rpc(name, args) {
    await db.exec("set role service_role");
    try { return { error: null, data: await one(`select public.${name}(${Object.keys(args).map((k, i) => `${k} => $${i + 1}`).join(",")}) v`, Object.values(args)) }; }
    catch (error) { return { error, data: null }; }
    finally { await db.exec("reset role"); }
  } };
  /** Un passage complet : la tâche appelle le site, qui envoie. */
  const pass = async (extra = {}) => {
    const due = await dispatch(), [call] = await calls();
    if (!due) return null;
    eq(call.url, "http://site:3000/api/internal/notifications/email");
    return (await handleEmailDispatch(new Request(call.url, { method: "POST", headers: call.headers, body: "{}" }), { ...env, ...extra }, () => rpc, () => assert.fail("aucun autre fournisseur"))).json();
  };

  // Parcours nominal ; une personne sans préférence enregistrée ne reçoit rien.
  const first = await notify(); await notify("quote_received", other);
  eq((await pass()).accepted, 1);
  eq(await row(first), { status: "accepted", attempts: 1, retry_stopped: false });
  eq([smtp.mails.length, new RegExp(`^To: ${user}@exemple\\.test$`, "m").test(smtp.mails[0]), /priv|120/.test(smtp.mails[0].split("\r\n\r\n").slice(1).join())], [1, true, false]);
  eq(await pass(), null); // anti-doublon : plus rien à faire

  // Messages : un seul e-mail tant que le premier n'est pas lu, puis de nouveau après lecture.
  const m1 = await notify("message_received"), m2 = await notify("message_received");
  eq(await pass(), { processed: 2, accepted: 1, uncertain: 0, skipped: 1, unconfirmed: 0 });
  eq([(await row(m1)).status, (await row(m2)).status].sort(), ["accepted", "cancelled"]); // même instant : ordre libre
  await q("update public.notifications set read_at=now() where id=any($1)", [[m1, m2]]);
  await notify("message_received"); eq((await pass()).accepted, 1);

  // Déjà lue, trop ancienne, type coupé entre-temps : pas d'e-mail.
  const sent = smtp.mails.length;
  const read = await notify(); await q("update public.notifications set read_at=now() where id=$1", [read]);
  const old = await notify(); await q("update notification_delivery_private.outbox set created_at=now()-interval '13 hours' where notification_id=$1", [old]);
  eq((await pass()).skipped, 2);
  const muted = await notify(); await q("update public.notification_preferences set muted_kinds='{quote_received}' where user_id=$1", [user]);
  eq((await pass()).skipped, 1); eq((await row(muted)).status, "cancelled");
  await q("update public.notification_preferences set muted_kinds='{}' where user_id=$1", [user]);
  eq(smtp.mails.length, sent);

  // Refus temporaire : repris après 15 puis 30 minutes, trois essais au plus.
  smtp.mail = "421 4.7.0 Patientez";
  const later = await notify();
  for (const [attempt, wait, status] of [[1, 15, "pending"], [2, 30, "pending"], [3, 45, "failed"]]) {
    await pass();
    eq([await one("select attempts v from notification_delivery_private.outbox where notification_id=$1", [later]), (await row(later)).status], [attempt, status]);
    eq(await one("select round(extract(epoch from next_attempt_at-updated_at)/60)::int v from notification_delivery_private.outbox where notification_id=$1", [later]), wait);
    eq(await pass(), null);
    await q("update notification_delivery_private.outbox set next_attempt_at=now()-interval '1 second' where notification_id=$1", [later]);
  }
  eq(await pass(), null);
  smtp.mail = "250 OK";

  // Coupure après la remise, puis arrêt du site pendant un envoi : jamais refait.
  smtp.data = null;
  const doubt = await notify(); eq((await pass()).uncertain, 1);
  eq(await row(doubt), { status: "uncertain", attempts: 1, retry_stopped: true });
  smtp.data = "250 OK";
  await q("update notification_delivery_private.outbox set next_attempt_at=now()-interval '1 day'"); eq(await pass(), null);
  const crash = await notify();
  const lease = (await rpc.rpc("claim_external_notification", { p_channel: "email", p_provider: "smtp", p_idempotent: false })).data;
  eq((await rpc.rpc("authorize_smtp_notification", { p_id: lease.id, p_lease: lease.lease_token })).data, null); // réservé mais pas commencé : aucune adresse
  await rpc.rpc("begin_external_notification", { p_id: lease.id, p_lease: lease.lease_token });
  eq((await rpc.rpc("authorize_smtp_notification", { p_id: lease.id, p_lease: randomUUID() })).data, null);
  const event = (await rpc.rpc("authorize_smtp_notification", { p_id: lease.id, p_lease: lease.lease_token })).data;
  eq(Object.keys(event).sort(), ["address", "event", "intervention_id", "kind", "subject", "support_ticket_id"]);
  await q("update notification_delivery_private.outbox set lease_until=now()-interval '1 second' where id=$1", [lease.id]);
  const before = smtp.mails.length;
  eq((await pass()).skipped, 1);
  eq([await row(crash), smtp.mails.length], [{ status: "uncertain", attempts: 1, retry_stopped: true }, before]);

  // Limites : la file attend, puis repart quand la fenêtre se libère.
  const waiting = await notify();
  eq((await pass({ NOTIFICATIONS_EMAIL_MAX_HEURE: "3" })).limited, true);
  eq((await pass({ NOTIFICATIONS_EMAIL_MAX_JOUR: "3" })).limited, true);
  eq((await row(waiting)).status, "pending");
  await q("update notification_delivery_private.outbox set updated_at=now()-interval '61 minutes' where attempts>0");
  eq((await pass({ NOTIFICATIONS_EMAIL_MAX_HEURE: "3" })).accepted, 1);

  // Un canal sans fournisseur ne provoque pas d'appels sans fin.
  await q("update public.notification_preferences set push_enabled=true, email_enabled=false where user_id=$1", [user]);
  await notify(); eq(await dispatch(), 1); eq((await calls())[0].url, "http://site:3000/api/internal/notifications/push");
  await q("update notification_delivery_private.outbox set created_at=now()-interval '6 minutes' where channel='push'"); eq(await dispatch(), 0);
  await q("update public.notification_preferences set push_enabled=false, email_enabled=true where user_id=$1", [user]);

  // Adresse d'appel : seulement le site public en https ou les deux noms internes.
  await notify();
  for (const bad of ["http://site.exemple.test:3000", "http://site:3000/x", "http://127.0.0.1:3000", "http://site"]) {
    await q("update vault.decrypted_secrets set decrypted_secret=$1 where name like '%origin'", [bad]);
    await refused(dispatch(), "P0001");
  }
  for (const good of ["http://host.docker.internal:3190", "https://site.exemple.test"]) {
    await q("update vault.decrypted_secrets set decrypted_secret=$1 where name like '%origin'", [good]);
    eq(await dispatch(), 1); await calls();
  }

  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    for (const sql of ["select public.authorize_smtp_notification(null,null)", "select public.smtp_notification_allowance(1,1)", "select notification_delivery_private.smtp_unneeded(null)", "select public.claim_external_notification('email','smtp',false)"]) await refused(db.query(sql), "42501");
    await db.exec("reset role");
  }
  await refused(db.query("select public.claim_external_notification('email','resend',false)"), "22023");
  await refused(db.query("select public.claim_external_notification('push','smtp',false)"), "22023");
  console.log(`PASS smtp notifications: ${checks} checks`);
} catch (e) { console.error(e.message, e.code, e.stack?.split("\n").slice(0, 6).join("\n")); process.exitCode = 1; }
finally { await smtp.close(); await db.close(); }
