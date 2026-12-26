// Administration and second factor (2026-12-26, migration 20261226120001): securite.3, p6.o3, p6.2.
// Real migrations on an isolated PGlite, with the factor table of Supabase Auth added as a stub.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { asUser, freshDatabase, upgradeDatabase } from "./phase2-lot-a-http-harness.mjs";

const db = await freshDatabase();
const names = ["admin", "enrolled", "pending", "operator", "client", "artisan"];
const u = Object.fromEntries(names.map(n => [n, { id: randomUUID() }]));
const at = (user, aal) => ({ ...user, aal });
const refused = (promise, pattern) => assert.rejects(promise, error => { assert.match(`${error.code} ${error.message}`, pattern); return true; });
try {
  for (const n of names)
    await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())",
      [u[n].id, `${n}@example.test`, JSON.stringify({ full_name: `Compte ${n}`, role: n === "artisan" ? "artisan" : "client" })]);
  await db.query("update public.profiles set role='admin' where id=any($1)", [[u.admin.id, u.enrolled.id, u.pending.id]]);
  await db.query("insert into public.platform_operator_grants(user_id,scope,status,granted_by) values($1,'finance_write','active',$2),($1,'finance_read','active',$2)", [u.operator.id, u.admin.id]);

  // 0. Without the factor table (an installation that has none), nothing changes.
  assert.equal(await asUser(db, at(u.admin, "aal1"), "select public.is_admin() v"), true);
  await db.exec("create table auth.mfa_factors(id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
  await db.query("insert into auth.mfa_factors(user_id,status) values($1,'verified'),($2,'unverified'),($3,'verified')", [u.enrolled.id, u.pending.id, u.operator.id]);

  // 1. An administrator without a verified factor keeps every right with the password alone.
  for (const actor of [u.admin, u.pending]) {
    assert.equal(await asUser(db, at(actor, "aal1"), "select public.is_admin() v"), true);
    const access = await asUser(db, at(actor, "aal1"), "select public.platform_access() v");
    assert.deepEqual([access.super_admin, access.mfa], [true, { enrolled: false, verified: false, step_up_required: false }]);
  }
  assert.equal(await asUser(db, at(u.admin, "aal1"), "select count(*)::int v from public.profiles"), names.length);
  console.log("PASS: an administrator without a verified factor is not locked out");

  // 2. Once a factor is verified, the password alone opens nothing of the administration.
  const weak = at(u.enrolled, "aal1"), strong = at(u.enrolled, "aal2");
  assert.equal(await asUser(db, weak, "select public.is_admin() v"), false);
  assert.equal(await asUser(db, at(u.enrolled, null), "select public.is_admin() v"), false);
  assert.equal(await asUser(db, weak, "select public.has_platform_scope('finance_read') v"), false);
  assert.equal(await asUser(db, weak, "select count(*)::int v from public.profiles where id<>$1", [u.enrolled.id]), 0);
  let access = await asUser(db, weak, "select public.platform_access() v");
  assert.deepEqual([access.super_admin, access.scopes, access.super_admin_count, access.mfa], [false, [], null, { enrolled: true, verified: false, step_up_required: true }]);
  await refused(asUser(db, weak, "select public.record_artisan_application_decision($1,'suspend',0,$2,'Motif de suspension complet.') v", [u.artisan.id, randomUUID()]), /42501/);
  await refused(asUser(db, weak, "select public.review_artisan_credential($1,$2,1,'accepted','Pièce lisible et valide.') v", [randomUUID(), randomUUID()]), /PT403 platform_mfa_required/);
  await refused(asUser(db, weak, "select public.write_operator_profile($1,0,'save','{}'::jsonb) v", [randomUUID()]), /PT403 platform_mfa_required/);
  assert.equal(await asUser(db, strong, "select public.is_admin() v"), true);
  assert.equal(await asUser(db, strong, "select count(*)::int v from public.profiles"), names.length);
  access = await asUser(db, strong, "select public.platform_access() v");
  assert.deepEqual([access.super_admin, access.mfa], [true, { enrolled: true, verified: true, step_up_required: false }]);
  // An operator follows the same rule; a client with no right is never asked for a code.
  assert.equal(await asUser(db, at(u.operator, "aal1"), "select public.has_platform_scope('finance_write') v"), false);
  assert.equal(await asUser(db, at(u.operator, "aal2"), "select public.has_platform_scope('finance_write') v"), true);
  access = await asUser(db, at(u.operator, "aal1"), "select public.platform_access() v");
  assert.deepEqual([access.scopes, access.mfa.step_up_required], [[], true]);
  access = await asUser(db, at(u.client, "aal1"), "select public.platform_access() v");
  assert.deepEqual([access.super_admin, access.mfa.step_up_required], [false, false]);
  await refused(asUser(db, at(u.client, "aal1"), "select public.review_artisan_credential($1,$2,1,'accepted','Pièce lisible et valide.') v", [randomUUID(), randomUUID()]), /42501/);
  console.log("PASS: with a verified factor, a password-only session reads and decides nothing; the code restores every right");

  // 3. p6.o3: money documents and public settings always need the code, factor enrolled or not.
  const issuer = { legal_name: "Essai SARL", siret: "73282932000074", address: "1 rue Victor Hugo, 97200 Fort-de-France", vat_number: null, commission_vat_rate: null };
  for (const [sql, args] of [
    ["select public.platform_set_setting('commission_bps','{\"bps\":1200}'::jsonb,null) v", []],
    ["select public.platform_set_setting('invoice_issuer',$1::jsonb,null) v", [JSON.stringify(issuer)]],
    ["select public.platform_issue_invoice($1,'service',$2) v", [randomUUID(), randomUUID()]],
    ["select public.platform_issue_credit_note($1,$2,100,'Erreur de montant sur la facture.') v", [randomUUID(), randomUUID()]],
    ["select public.platform_set_billing_contact('profile',$1,'Compte client','1 rue Victor Hugo, 97200 Fort-de-France') v", [u.client.id]],
    ["select public.platform_decide_dispute($1,'review',1) v", [randomUUID()]],
    ["select public.platform_decide_contestation($1,'upheld','Avis sans rapport avec ce chantier.',1) v", [randomUUID()]],
    ["select public.write_coverage($1,0,'publish',array['97200']) v", [randomUUID()]],
    ["select public.write_warranty_policy($1,0,'save','Garantie','Texte des conditions.') v", [randomUUID()]],
  ]) await refused(asUser(db, at(u.admin, "aal1"), sql, args), /PT403 platform_mfa_required/);
  await refused(asUser(db, at(u.client, "aal2"), "select public.platform_set_setting('commission_bps','{\"bps\":1200}'::jsonb,null) v"), /42501/);
  console.log("PASS: invoices, credit notes, billing contacts, disputes, contestations, settings, service area and warranty terms require the code");

  // 4. p6.2: ceiling at 5 000 basis points, reason kept in the journal.
  const admin = at(u.admin, "aal2");
  await refused(asUser(db, admin, "select public.platform_set_setting('commission_bps','{\"bps\":5001}'::jsonb,null) v"), /P0001 Commission above the ceiling/);
  let saved = await asUser(db, admin, "select public.platform_set_setting('commission_bps','{\"bps\":5000}'::jsonb,null) v");
  assert.equal(saved.setting.value.bps, 5000);
  saved = await asUser(db, admin, "select public.platform_set_setting('commission_bps','{\"bps\":1000}'::jsonb,1,'  Retour au taux décidé le 21 novembre.  ') v");
  assert.deepEqual([saved.setting.value.bps, saved.setting.version], [1000, 2]);
  const journal = (await db.query("select details from public.platform_audit where action='setting_updated' order by id")).rows.map(r => r.details);
  assert.deepEqual(journal.map(d => [d.next.bps, d.reason ?? null]), [[5000, null], [1000, "Retour au taux décidé le 21 novembre."]]);
  await refused(asUser(db, admin, "select public.platform_set_setting('commission_bps','{\"bps\":900}'::jsonb,2,$1) v", ["x".repeat(501)]), /22023/);
  assert.ok((await asUser(db, admin, "select public.write_coverage($1,0,'publish',array['97200']) v", [randomUUID()])).version === 1);
  console.log("PASS: the commission stops at 5 000 basis points and the reason of a change is kept in the journal");
} finally { await db.close(); }

// 5. What the server does for an account, without its session, does not depend on its second factor.
const served = await freshDatabase();
try {
  const [admin, operator, client] = [randomUUID(), randomUUID(), randomUUID()];
  for (const id of [admin, operator, client])
    await served.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())", [id, `${id}@example.test`, JSON.stringify({ full_name: "Compte essai", role: "client" })]);
  await served.query("update public.profiles set role='admin' where id=$1", [admin]);
  await served.query("insert into public.platform_operator_grants(user_id,scope,status,granted_by) values($1,'finance_write','active',$2)", [operator, admin]);
  await served.exec("create table auth.mfa_factors(id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
  await served.query("insert into auth.mfa_factors(user_id,status) values($1,'verified'),($2,'verified')", [admin, operator]);
  const job = (await served.query("insert into public.interventions(client_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents) values($1,'panel','Panne synthétique sans client réel','12 rue Essai','97200','Fort-de-France','scheduled',10000,20000) returning id", [client])).rows[0].id;
  for (const id of [admin, operator]) {
    await served.query("insert into public.notification_preferences(user_id,email_enabled,push_enabled) values($1,true,true) on conflict(user_id) do update set email_enabled=true,push_enabled=true", [id]);
    await served.query("insert into public.notifications(recipient_id,kind,title,body,intervention_id,dedupe_key) values($1,'payment_confirmed','Essai','Essai',$2,$3)", [id, job, `essai:${id}`]);
  }
  const eligible = async (id, channel) => (await served.query("select notification_delivery_private.eligible(id,$2) v from public.notifications where recipient_id=$1 and dedupe_key=$3", [id, channel, `essai:${id}`])).rows[0].v;
  assert.deepEqual([await eligible(admin, "email"), await eligible(admin, "push")], [true, true]);
  assert.equal(await eligible(operator, "email"), false, "an account without access to the dossier still receives nothing");
  const offer = actor => served.query("select public.save_subscription_offer($1,$2,null,0,false,$3) v", [actor, randomUUID(), JSON.stringify({ role: "client", label: "Offre essai", active: true, price_id: `price_${actor.slice(0, 8)}`, amount_cents: 1234, currency: "eur", interval: "month", interval_count: 1, tax_behavior: "inclusive" })]);
  assert.equal((await offer(admin)).rows[0].v.version, 1);
  assert.equal((await offer(operator)).rows[0].v.version, 1);
  await refused(offer(client), /42501/);
  // The session itself is still checked first, by the guard of the route.
  assert.equal(await asUser(served, { id: admin, aal: "aal2" }, "select public.subscription_guard(true) v"), "operator");
  await refused(asUser(served, { id: admin, aal: "aal1" }, "select public.subscription_guard(true) v"), /42501/);
  console.log("PASS: notifications and subscription offers keep working for an account with a second factor");
} finally { await served.close(); }

// 6. The migrations on a database already filled; and a role that cannot read the factors is reported.
const filled = await freshDatabase({ before: "20261226120001" });
try {
  const admin = { id: randomUUID() }, artisan = { id: randomUUID() }, client = { id: randomUUID() };
  for (const [user, role] of [[admin, "client"], [artisan, "artisan"], [client, "client"]])
    await filled.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())", [user.id, `${user.id}@example.test`, JSON.stringify({ full_name: "Éloïse Essai", role })]);
  await filled.query("update public.profiles set role='admin' where id=$1", [admin.id]);
  await filled.query("insert into public.artisan_profiles(user_id,company_name,siret,address,postal_codes,categories,application_status,available) values($1,'Élec Essai','12345678901234','1 rue Essai','{97200}','{panel}','approved',true) on conflict(user_id) do update set company_name=excluded.company_name,siret=excluded.siret,application_status='approved',available=true", [artisan.id]);
  await filled.query("update public.profiles set artisan_approved=true where id=$1", [artisan.id]);
  await filled.query("insert into public.platform_settings(key,value,updated_by) values('commission_bps','{\"bps\":6000}',$1)", [admin.id]);
  await filled.query("insert into public.platform_billing_contacts(subject_kind,subject_id,legal_name,address,updated_by) values('profile',$1,'Client Essai','4 rue Essai',$2)", [client.id, admin.id]);
  await filled.exec("create table auth.mfa_factors(id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null); alter table auth.mfa_factors enable row level security");
  await upgradeDatabase(filled, "20261226120001");
  assert.equal(await asUser(filled, at(admin, "aal1"), "select public.is_admin() v"), true);
  assert.deepEqual((await filled.query("select p.artisan_approved,a.application_status,a.siret from public.profiles p join public.artisan_profiles a on a.user_id=p.id where p.id=$1", [artisan.id])).rows[0], { artisan_approved: true, application_status: "approved", siret: "12345678901234" });
  assert.equal((await filled.query("select value->>'bps' v from public.platform_settings where key='commission_bps'")).rows[0].v, "6000");
  // Same check, functions owned by a role without any right on the factors, then with the right but stopped by RLS.
  await filled.exec("create role narrow; grant usage on schema public, auth to narrow; alter function public.platform_mfa_enrolled() owner to narrow");
  const guard = /do \$\$[\s\S]*?end \$\$;/.exec(await readFile(new URL("../supabase/migrations/20261226120101_administration_review_fixes.sql", import.meta.url), "utf8"))[0];
  await refused(filled.exec(guard), /P0001 The role narrow cannot read auth\.mfa_factors/);
  await filled.exec("grant select on auth.mfa_factors to narrow");
  await refused(filled.exec(guard), /P0001 The role narrow cannot read auth\.mfa_factors/);
  await filled.exec("alter role narrow bypassrls");
  await filled.exec(guard);
  console.log("PASS: the migrations keep the accounts, applications and settings already recorded, and stop when the factors cannot be read");
} finally { await filled.close(); }
