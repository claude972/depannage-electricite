// ADM-02 — the decision and its log entry (reason, « definitive ») are one transaction (migration
// 20261123090000), in real isolated SQL (PGlite). Follow-up R-SRV-19 of the diff review. Not a live
// Supabase claim.
import assert from "node:assert/strict";
import { completeApplications } from "./artisan-application-fixture.mjs";
import { readdir, readFile } from "node:fs/promises";
import { isolatedMigrationSql } from "./sql-isolated-migrations.mjs";

const { PGlite } = await import(process.env.PGLITE_MODULE || "@electric-sql/pglite");
const db = new PGlite();
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, raw_user_meta_data jsonb default '{}', email text,
      is_anonymous boolean not null default false, email_confirmed_at timestamptz, phone text, phone_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
    grant usage on schema auth to authenticated, anon, service_role;
    grant execute on function auth.uid() to authenticated, anon, service_role;
    create schema storage;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
  `);
  const dir = new URL("../supabase/migrations/", import.meta.url);
  for (const name of (await readdir(dir)).filter((n) => n.endsWith(".sql")).sort()) {
    const migration = await isolatedMigrationSql(db, name, await readFile(new URL(name, dir), "utf8"));
    await db.exec(migration.replace("create extension if not exists pgcrypto;", "-- stub for isolated test"));
  }
  await completeApplications(db);
  let checks = 0;
  const eq = (a, b, m) => { assert.deepEqual(a, b, m); checks++; };
  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const one = async (sql, args = []) => (await q(sql, args))[0]?.v;
  async function as(actor, role) { await db.exec("reset role"); await q("select set_config('request.jwt.claim.sub',$1,false)", [actor ?? ""]); if (role) await db.exec(`set role ${role}`); }
  const deny = async (p, code) => { await assert.rejects(p, (e) => e.code === code || (console.error("unexpected", e.code, e.message), false), `attendu ${code}`); checks++; };
  const ids = Object.fromEntries(["artisan", "admin", "client"].map((x) => [x, crypto.randomUUID()]));
  for (const [n, id] of Object.entries(ids)) await q("insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at)values($1,$2,$3,now())", [id, JSON.stringify({ role: n === "artisan" ? "artisan" : "client", full_name: "QA" }), n + "@example.invalid"]);
  await q("update public.profiles set role='admin' where id=$1", [ids.admin]);
  await q("insert into public.artisan_profiles(user_id)values($1)on conflict do nothing", [ids.artisan]);
  await q("update public.artisan_profiles set company_name='QA entreprise',siret='12345678901234',address='QA adresse 97200',postal_codes=array['97200'],categories=array['panel'],application_status='submitted',submitted_at=now() where user_id=$1", [ids.artisan]);
  const dossier = async () => (await q("select application_status s,application_version v from public.artisan_profiles where user_id=$1", [ids.artisan]))[0];
  const log = () => q("select kind,title,body,actor_id,payload,dedupe_key from public.notifications where recipient_id=$1 and payload->>'application_decision' is not null order by created_at,id", [ids.artisan]);
  const call = async (who, args) => { await as(ids[who], "authenticated"); try { return await one("select public.record_artisan_application_decision($1,$2,$3,$4,$5,$6)v", args); } finally { await as(null, null); } };
  const REASON = "Activité hors périmètre, candidature non retenue.";
  let d = await dossier();

  // ---- 1. Rights and validation: nothing is decided, nothing is logged.
  await deny(call("client", [ids.artisan, "request_changes", d.v, crypto.randomUUID(), REASON, true]), "42501");
  await deny(call("artisan", [ids.artisan, "approve", d.v, crypto.randomUUID(), null, false]), "42501");
  await deny(call("admin", [ids.artisan, "request_changes", d.v, crypto.randomUUID(), null, false]), "22023");
  await deny(call("admin", [ids.artisan, "request_changes", d.v, crypto.randomUUID(), "court", true]), "22023");
  await deny(call("admin", [ids.artisan, "suspend", d.v, crypto.randomUUID(), REASON, true]), "22023");
  await deny(call("admin", [ids.artisan, "delete", d.v, crypto.randomUUID(), REASON, false]), "22023");
  eq([(await dossier()).s, (await log()).length], ["submitted", 0], "refus de droits ou de validation : ni décision ni journal");

  // ---- 2. Definitive refusal: decision and log entry together.
  const command = crypto.randomUUID();
  eq(await call("admin", [ids.artisan, "request_changes", d.v, command, "  " + REASON + "  ", true]), { success: true, reason_recorded: true }, "décision enregistrée avec son motif");
  let rows = await log();
  eq((await dossier()).s, "changes_requested", "dossier renvoyé");
  eq(rows.length, 1, "une entrée au journal des décisions");
  eq([rows[0].kind, rows[0].title, rows[0].body, rows[0].actor_id, rows[0].dedupe_key], ["account_suspended", "Candidature refusée", "Motif communiqué par l’exploitant : " + REASON, ids.admin, "application-decision:" + command], "même forme que l’écriture de la route");
  eq(rows[0].payload, { application_decision: "request_changes", reason: REASON, application_version: d.v, definitive: true }, "motif, version et marque « définitif »");

  // ---- 3. The guard of 20261122170000 sees it at once: no window between decision and refusal.
  await as(ids.artisan, "authenticated");
  await deny(q("select public.submit_artisan_application()"), "P0001");
  await as(null, null);

  // ---- 4. Replay of the same command: no second decision, no second entry.
  eq(await call("admin", [ids.artisan, "request_changes", d.v, command, REASON, true]), { success: true, reason_recorded: true }, "rejeu accepté");
  eq((await log()).length, 1, "rejeu : toujours une seule entrée");
  // R-SRV-21 (migration 20261123100000): a replay with another reason or mark is refused, never « recorded ».
  await deny(call("admin", [ids.artisan, "request_changes", d.v, command, "Autre motif saisi après coup, différent.", true]), "P0001");
  await deny(call("admin", [ids.artisan, "request_changes", d.v, command, REASON, false]), "P0001");
  eq((await log()).length, 1, "rejeu divergent : journal inchangé");

  // ---- 5. A stale version fails as a whole: no orphan log entry.
  await deny(call("admin", [ids.artisan, "suspend", d.v - 1, crypto.randomUUID(), REASON, false]), "P0001");
  eq((await log()).length, 1, "version périmée : aucune entrée orpheline");

  // ---- 6. Atomicity: if the log entry cannot be written, the decision is rolled back too.
  await db.exec(`create function public.qa_log_abort() returns trigger language plpgsql as $$begin if new.payload->>'reason' like 'QA échec%' then raise exception 'QA log failure' using errcode='55000'; end if; return new; end;$$;
    create trigger qa_log_abort before insert on public.notifications for each row execute function public.qa_log_abort();`);
  d = await dossier();
  await q("update public.artisan_profiles set application_status='submitted',submitted_at=now() where user_id=$1", [ids.artisan]);
  d = await dossier();
  await deny(call("admin", [ids.artisan, "request_changes", d.v, crypto.randomUUID(), "QA échec d’écriture du journal", true]), "55000");
  eq((await dossier()).s, "submitted", "journal en échec : la décision n’est pas appliquée non plus");
  await db.exec("drop trigger qa_log_abort on public.notifications; drop function public.qa_log_abort()");

  // ---- 7. A positive decision without reason is logged too (2026-12-26, p3.6): one entry, no reason.
  d = await dossier();
  eq((await q("select refused_at from public.artisan_profiles where user_id=$1", [ids.artisan]))[0].refused_at !== null, true, "le refus est porté par le dossier");
  const silent = crypto.randomUUID();
  eq(await call("admin", [ids.artisan, "approve", d.v, silent, null, false]), { success: true, reason_recorded: false }, "approbation sans motif");
  rows = await log();
  eq([(await dossier()).s, rows.length], ["approved", 2], "approuvé, décision inscrite au journal");
  eq([rows[1].kind, rows[1].title, rows[1].body], ["account_approved", "Candidature approuvée", "Votre dossier professionnel est approuvé. Activez votre disponibilité pour recevoir des offres de mission."], "approbation sans motif : la disponibilité à activer est dite");
  eq(rows[1].payload, { application_decision: "approve", application_version: d.v }, "aucun motif inventé");
  eq((await q("select refused_at from public.artisan_profiles where user_id=$1", [ids.artisan]))[0].refused_at, null, "une approbation lève le refus");
  // R-SRV-21: replaying it later with a reason never changes the entry.
  await deny(call("admin", [ids.artisan, "approve", d.v, silent, "Motif ajouté lors d’un rejeu tardif.", false]), "P0001");
  eq(await call("admin", [ids.artisan, "approve", d.v, silent, null, false]), { success: true, reason_recorded: false }, "rejeu identique sans motif");
  eq((await log()).length, 2, "aucune entrée tardive");
  // p5.o1: one decision = one notification (the trigger on profiles stays silent).
  const all = async () => (await q("select title from public.notifications where recipient_id=$1 order by created_at,id", [ids.artisan])).map(r => r.title);
  eq(await all(), ["Candidature refusée", "Candidature approuvée"], "aucune notification en double pour l’approbation");

  // ---- 8. Suspension keeps the availability aside; the reinstatement restores it (p5.4).
  await q("update public.artisan_profiles set available=true where user_id=$1", [ids.artisan]);
  d = await dossier();
  await call("admin", [ids.artisan, "suspend", d.v, crypto.randomUUID(), REASON, false]);
  eq((await q("select application_status s,available a,available_before_suspension b from public.artisan_profiles where user_id=$1", [ids.artisan]))[0], { s: "suspended", a: false, b: true }, "suspendu : disponibilité coupée et mémorisée");
  eq((await all()).slice(2), ["Compte professionnel suspendu"], "suspension : une seule notification, celle qui porte le motif");
  d = await dossier();
  await call("admin", [ids.artisan, "reinstate", d.v, crypto.randomUUID(), null, false]);
  eq((await q("select application_status s,available a,available_before_suspension b from public.artisan_profiles where user_id=$1", [ids.artisan]))[0], { s: "approved", a: true, b: null }, "réactivé : disponibilité d’avant la suspension");
  rows = await log();
  eq([rows.at(-1).title, rows.at(-1).body], ["Compte professionnel réactivé", "Votre compte professionnel est réactivé. Votre disponibilité est activée : vous pouvez recevoir des offres de mission."], "réactivation : une notification exacte");
  eq((await all()).length, 4, "réactivation : pas de second message");

  // ---- 9. Editing the dossier or a request for changes no longer switches the availability off (p3.7).
  await as(ids.artisan, "authenticated");
  await q("select public.save_artisan_profile('QA entreprise','12345678901234','EI',1,'QA adresse 97200',array['97200'],array['panel'])");
  await q("select public.submit_artisan_application()");
  await as(null, null);
  eq((await q("select application_status s,available a from public.artisan_profiles where user_id=$1", [ids.artisan]))[0], { s: "submitted", a: true }, "dossier modifié puis soumis : disponibilité conservée");
  eq((await one("select artisan_approved v from public.profiles where id=$1", [ids.artisan])), false, "mais plus d’approbation, donc aucune offre");
  d = await dossier();
  await call("admin", [ids.artisan, "request_changes", d.v, crypto.randomUUID(), REASON, false]);
  eq((await q("select application_status s,available a,refused_at r from public.artisan_profiles where user_id=$1", [ids.artisan]))[0], { s: "changes_requested", a: true, r: null }, "corrections demandées : disponibilité conservée, pas de refus");

  // ---- 10. Refusal then reopening (p3.o3): the dossier carries the refusal, the command lifts it.
  await as(ids.artisan, "authenticated"); await q("select public.submit_artisan_application()"); await as(null, null);
  d = await dossier();
  await call("admin", [ids.artisan, "request_changes", d.v, crypto.randomUUID(), REASON, true]);
  await as(ids.artisan, "authenticated");
  await deny(q("select public.submit_artisan_application()"), "P0001");
  // Saving the dossier does not lift the refusal.
  await q("select public.save_artisan_profile('QA entreprise','12345678901234','EI',1,'QA adresse 97200',array['97200'],array['panel'])");
  await deny(q("select public.submit_artisan_application()"), "P0001");
  await as(null, null);
  // The refusal no longer depends on the notification log (a purge would not lift it).
  eq(await one("select public.artisan_application_refused($1) v", [ids.artisan]), true, "refus lu dans le dossier");
  d = await dossier();
  eq(d.s, "draft", "dossier modifié après le refus : brouillon, toujours refusé");
  const reopen = async (who, args) => { await as(ids[who], "authenticated"); try { return await one("select public.reopen_artisan_application($1,$2,$3,$4)v", args); } finally { await as(null, null); } };
  const reopening = crypto.randomUUID();
  await deny(reopen("artisan", [ids.artisan, d.v, reopening, REASON]), "42501");
  await deny(reopen("admin", [ids.artisan, d.v, reopening, "court"]), "22023");
  await deny(reopen("admin", [ids.artisan, d.v - 1, reopening, REASON]), "P0001");
  eq(await reopen("admin", [ids.artisan, d.v, reopening, REASON]), { success: true, reason_recorded: true }, "réouverture enregistrée");
  eq(await reopen("admin", [ids.artisan, d.v, reopening, REASON]), { success: true, reason_recorded: true }, "rejeu de la réouverture");
  await deny(reopen("admin", [ids.artisan, (await dossier()).v, crypto.randomUUID(), REASON]), "P0001");
  rows = await log();
  eq([rows.at(-1).title, rows.at(-1).payload.reopened, rows.filter(r => r.payload.reopened).length], ["Candidature rouverte", true, 1], "une seule entrée de réouverture");
  eq(await one("select public.artisan_application_refused($1) v", [ids.artisan]), false, "refus levé");
  await as(ids.artisan, "authenticated"); await q("select public.submit_artisan_application()"); await as(null, null);
  eq((await dossier()).s, "submitted", "la candidature rouverte peut être soumise");

  console.log(`PASS: an application decision and its log entry are one transaction (${checks} checks, isolated PostgreSQL, not live Supabase)`);
} finally { await db.close(); }
