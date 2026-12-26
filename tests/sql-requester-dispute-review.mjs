// p6.12 (migration 20261226190001): the requester follows a dispute on a settled payment and is told
// when it opens and when it is decided. Real migrations on an isolated PGlite.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase } from "./phase2-lot-a-http-harness.mjs";

const db = await freshDatabase();
const names = ["owner", "creator", "manager", "viewer", "client", "stranger", "artisan", "admin"];
const u = Object.fromEntries(names.map(n => [n, { id: randomUUID() }]));
const one = async (query, args = []) => (await db.query(query, args)).rows[0];
const PRIVATE = "Sujet confidentiel de la finance", STORY = "Description confidentielle de la finance.", NOTE = "Note interne confidentielle.";
const notes = async job => (await db.query("select recipient_id,title,body,payload from public.notifications where intervention_id=$1 and payload->>'subject'='payment_dispute' order by created_at,title", [job])).rows;
const who = (rows, title) => rows.filter(r => r.title === title).map(r => names.find(n => u[n].id === r.recipient_id)).sort();
const state = (user, quote) => asUser(db, user, "select public.requester_payment_dispute($1) v", [quote]);
const NONE = { state: "none", by_requester: false, no_refund: false };
try {
  for (const n of names)
    await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())",
      [u[n].id, `${n}@example.test`, JSON.stringify({ full_name: `Compte ${n}`, role: n === "artisan" ? "artisan" : "client" })]);
  await db.query("update public.profiles set role='admin' where id=$1", [u.admin.id]);
  const org = (await one("insert into public.organizations(name,owner_id) values('Syndic Essai',$1) returning id", [u.owner.id])).id;
  await db.query("insert into public.organization_members(organization_id,user_id,role) values($1,$2,'owner'),($1,$3,'manager'),($1,$4,'viewer')", [org, u.owner.id, u.manager.id, u.viewer.id]);
  const site = (await one("insert into public.sites(organization_id,name,type,address,budget_cents) values($1,'Résidence Essai','syndic','1 rue Victor Hugo',100000) returning id", [org])).id;
  const settled = async (client, siteId = null) => {
    await db.exec("set session_replication_role = replica");
    const job = (await one("insert into public.interventions(client_id,artisan_id,site_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,status,paid_at) values($1,$2,$3,'socket','Intervention de recette','Adresse fictive','97200','Fort-de-France','scheduled',2000,5000,'paid',now()) returning id", [client.id, u.artisan.id, siteId])).id;
    const quote = (await one("insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_rate,tax_cents,total_cents,status,accepted_at) values($1,$2,'[]',6510,0,0,6510,'accepted',now()) returning id", [job, u.artisan.id])).id;
    const payment = (await one("insert into public.payments(quote_id,session_id,total_cents,status,paid_at) values($1,$2,6510,'paid',now()) returning id", [quote, `cs_test_${randomUUID()}`])).id;
    await db.exec("set session_replication_role = origin");
    return { job, quote, payment };
  };
  const personal = await settled(u.client), shared = await settled(u.creator, site);
  const open = (payment, origin) => asUser(db, u.admin, "select public.platform_open_dispute($1,$2,$3,$4,$5) v", [randomUUID(), payment, origin, PRIVATE, STORY]);
  const decide = (id, action, version, note = "", outcome = null) => asUser(db, u.admin, "select public.platform_decide_dispute($1,$2,$3,$4,$5) v", [id, action, version, note, outcome]);

  // 1. Personal dossier: none, open, under review, decided without refund.
  assert.deepEqual(await state(u.client, personal.quote), NONE);
  const first = (await open(personal.payment, "client")).dispute;
  assert.deepEqual(await state(u.client, personal.quote), { state: "open", by_requester: true, no_refund: false });
  await decide(first.id, "review", 1);
  assert.equal((await state(u.client, personal.quote)).state, "under_review");
  await decide(first.id, "resolve", 2, NOTE, "no_refund");
  assert.deepEqual(await state(u.client, personal.quote), { state: "resolved", by_requester: true, no_refund: true });
  for (const outsider of [u.stranger, u.artisan, u.manager]) assert.equal(await state(outsider, personal.quote), null);
  await assert.rejects(db.transaction(async tx => { await tx.exec("set local role anon"); await tx.query("select public.requester_payment_dispute($1)", [personal.quote]); }), /permission denied/);

  // 2. One notice at the opening, one at the decision, none for the intermediate review.
  const told = await notes(personal.job);
  assert.deepEqual(told.map(r => r.title).sort(), ["Réclamation enregistrée", "Réclamation traitée"]);
  assert.ok(told.every(r => r.recipient_id === u.client.id && /^Votre réclamation/.test(r.body)));

  // 3. Organisation dossier: the managers are told and may follow it; the reader is not.
  const second = (await open(shared.payment, "platform")).dispute;
  assert.deepEqual(await state(u.manager, shared.quote), { state: "open", by_requester: false, no_refund: false });
  assert.equal(await state(u.viewer, shared.quote), null);
  await decide(second.id, "close", 1, NOTE);
  assert.equal((await state(u.owner, shared.quote)).state, "closed");
  const team = await notes(shared.job);
  assert.deepEqual(who(team, "Réclamation enregistrée"), ["manager", "owner"]);
  assert.deepEqual(who(team, "Réclamation traitée"), ["manager", "owner"]);
  assert.ok(team.every(r => /^Une réclamation/.test(r.body)));

  // 4. Nothing private to the finance team leaks, and its tables stay closed.
  for (const row of [...told, ...team]) assert.doesNotMatch(JSON.stringify(row), /confidentiel|no_refund|rembours/i);
  assert.equal(await asUser(db, u.client, "select count(*)::int v from public.platform_disputes"), 0);

  // 5. The dated steps of the dossier (operations route) are readable by its participants.
  await db.query("insert into public.audit_log(intervention_id,actor_id,action,detail) values($1,$2,'complete','{}')", [personal.job, u.artisan.id]);
  assert.equal(await asUser(db, u.client, "select count(*)::int v from public.audit_log where intervention_id=$1 and action='complete' and detail is not null", [personal.job]), 1);
  assert.equal(await asUser(db, u.stranger, "select count(*)::int v from public.audit_log where intervention_id=$1", [personal.job]), 0);
  console.log("sql-requester-dispute-review: OK");
} finally {
  await db.close();
}
