import { testMandates } from "./artisan-mandate-fixture.mjs";
// Back-office search, assignment and names (2026-12-26, migration 20261226120003): p5.1, p5.2,
// p5.5, p5.o3. Real migrations on an isolated PGlite.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase } from "./phase2-lot-a-http-harness.mjs";
import { completeApplications } from "./artisan-application-fixture.mjs";
import { searchFold } from "../shared/search-fold.ts";
import { ASSIGNMENT_REFUSALS } from "../shared/assignment-refusals.ts";

const db = await freshDatabase();
await completeApplications(db);
const names = ["admin", "client", "good", "away", "zone", "skill", "declined", "pending", "operator", "stranger"];
const artisans = ["good", "away", "zone", "skill", "declined", "pending"];
const u = Object.fromEntries(names.map(n => [n, { id: randomUUID() }]));
const refused = (promise, pattern) => assert.rejects(promise, error => { assert.match(`${error.code} ${error.message}`, pattern); return true; });
const one = async (query, args = []) => (await db.query(query, args)).rows[0];
try {
  const full = { client: "Éloïse Bernardin", good: "Théodule Cévaër", operator: "Opératrice Assistance" };
  for (const n of names)
    await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())",
      [u[n].id, `${n}@example.test`, JSON.stringify({ full_name: full[n] ?? `Compte ${n}`, role: artisans.includes(n) ? "artisan" : "client" })]);
  await testMandates(db, [u.good.id]);
  await db.query("update public.profiles set role='admin' where id=$1", [u.admin.id]);
  await db.query("insert into public.platform_operator_grants(user_id,scope,status,granted_by) values($1,'support_read','active',$2)", [u.operator.id, u.admin.id]);
  const org = (await one("insert into public.organizations(name,owner_id) values('Résidence Bœuf-Gras',$1) returning id", [u.client.id])).id;
  for (const n of artisans)
    await db.query("insert into public.artisan_profiles(user_id,company_name,siret,address,postal_codes,categories,application_status,available) values($1,'Élec',$2,'1 rue Victor Hugo',$3,$4,$5,$6) on conflict(user_id) do update set company_name=excluded.company_name,siret=excluded.siret,address=excluded.address,postal_codes=excluded.postal_codes,categories=excluded.categories,application_status=excluded.application_status,available=excluded.available",
      [u[n].id, "73282932000074", n === "zone" ? ["97240", "97200"] : ["97231"], n === "skill" ? ["lighting"] : ["socket"], n === "pending" ? "submitted" : "approved", n !== "away"]);
  await db.query("update public.profiles set artisan_approved=true where id=any($1)", [artisans.filter(n => n !== "pending").map(n => u[n].id)]);
  await db.exec("set session_replication_role = replica");
  const job = (await one("insert into public.interventions(client_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,status) values($1,'socket','Prise brûlée côté évier.','12 allée des Flamboyants','97231','Le Robert','scheduled',1000,2000,'requested') returning id", [u.client.id])).id;
  await db.exec("set session_replication_role = origin");
  await db.query("insert into public.mission_declines(intervention_id,artisan_id,reason) values($1,$2,'Trop loin')", [job, u.declined.id]);

  // 1. p5.1: the same folding on both sides (SQL here, shared/search-fold.ts in the routes).
  for (const text of ["Éloïse Bernardin", "Théodule CÉVAËR", "Prise brûlée côté évier", "Bœuf-Gras Ægir", "L’Ajoupa-Bouillon 97216"])
    assert.equal((await one("select public.search_fold($1) v", [text])).v, searchFold(text), text);
  assert.equal(searchFold("Éloïse BERNARDIN"), "eloise bernardin");
  const found = async (sql, q) => (await asUser(db, u.admin, sql, [`%${searchFold(q)}%`]));
  for (const q of ["eloise", "Bernardin", "ÉLOÏSE", "éloïse b"]) assert.equal(await found("select count(*)::int v from public.profiles p where public.directory_profile_name(p) ilike $1", q), 1, q);
  for (const q of ["Theodule", "cevaer"]) assert.equal(await found("select p.id v from public.profiles p where public.directory_profile_name(p) ilike $1", q), u.good.id, q);
  for (const q of ["boeuf", "residence"]) assert.equal(await found("select o.id v from public.organizations o where public.directory_organization_name(o) ilike $1", q), org, q);
  for (const q of ["evier", "brulee", "robert", "97231", "flamboyants"]) assert.equal(await found("select i.id v from public.interventions i where public.admin_search_text(i) ilike $1", q), job, q);
  assert.equal(await found("select count(*)::int v from public.interventions i where public.admin_search_text(i) ilike $1", "lavabo"), 0);
  // The computed fields give nothing more than the rows the caller already reads.
  assert.equal(await asUser(db, u.stranger, "select count(*)::int v from public.interventions i where public.admin_search_text(i) ilike '%evier%'"), 0);
  console.log("PASS: clients, artisans, organisations and dossiers are found without accents or capitals, and only among the rows the caller may read");

  // 2. p5.2: each refusal of an assignment has its own name, read before choosing and answered when trying.
  const expected = { good: null, away: "artisan_unavailable", zone: "artisan_out_of_zone", skill: "artisan_missing_skill", declined: "artisan_declined", pending: "artisan_not_approved" };
  const listed = await asUser(db, u.admin, "select public.admin_assignment_candidates($1,$2) v", [job, artisans.map(n => u[n].id).concat(u.client.id)]);
  assert.equal(listed.length, artisans.length);
  for (const n of artisans) {
    const row = listed.find(r => r.artisan_id === u[n].id);
    assert.equal(row.refusal, expected[n], n);
    if (expected[n]) assert.ok(ASSIGNMENT_REFUSALS[expected[n]], expected[n]);
  }
  const zone = listed.find(r => r.artisan_id === u.zone.id);
  assert.deepEqual([zone.postal_codes, zone.categories, zone.available, zone.capacity_reached], [["97240", "97200"], ["socket"], true, false]);
  for (const actor of [u.client, u.good, u.operator]) await refused(asUser(db, actor, "select public.admin_assignment_candidates($1,$2) v", [job, [u.good.id]]), /42501/);
  await refused(asUser(db, u.admin, "select public.admin_assignment_candidates($1,$2) v", [randomUUID(), [u.good.id]]), /P0002/);
  for (const n of artisans.filter(n => expected[n]))
    await refused(asUser(db, u.admin, "select to_jsonb(public.reassign_intervention($1,$2,'Choix de l’administration.')) v", [job, u[n].id]), new RegExp(`P0001 ${expected[n]}$`));
  await refused(asUser(db, u.admin, "select to_jsonb(public.reassign_intervention($1,$2,'Choix de l’administration.')) v", [job, u.client.id]), /P0001 artisan_not_approved$/);
  assert.equal((await one("select artisan_id v from public.interventions where id=$1", [job])).v, null);
  const assigned = await asUser(db, u.admin, "select to_jsonb(public.reassign_intervention($1,$2,'Choix de l’administration.')) v", [job, u.good.id]);
  assert.deepEqual([assigned.artisan_id, assigned.status], [u.good.id, "assigned"]);
  await refused(asUser(db, u.client, "select to_jsonb(public.reassign_intervention($1,$2,'x')) v", [job, u.good.id]), /42501/);
  console.log("PASS: an assignment refused by a rule names it (approval, availability, zone, skill, earlier decline); nothing is written, and an eligible artisan is assigned");

  // 3. p5.5, p5.o3: names and roles for the administration; the support operator reads requesters only.
  const everyone = [u.client.id, u.good.id, u.admin.id, u.stranger.id];
  let labels = await asUser(db, u.admin, "select public.platform_account_labels($1) v", [everyone]);
  assert.deepEqual(labels.find(l => l.id === u.client.id), { id: u.client.id, name: "Éloïse Bernardin", role: "client" });
  assert.equal(labels.length, 4);
  await asUser(db, u.client, "select public.create_support_ticket($1,'Question sur ma facture','Je ne retrouve pas ma facture du mois dernier.',null) v", [randomUUID()]);
  labels = await asUser(db, u.operator, "select public.platform_account_labels($1) v", [everyone]);
  assert.deepEqual(labels.map(l => l.name).sort(), ["Compte admin", "Éloïse Bernardin"]);
  for (const actor of [u.client, u.good, u.stranger]) await refused(asUser(db, actor, "select public.platform_account_labels($1) v", [everyone]), /42501/);
  console.log("PASS: the administration reads names and roles; a support operator reads those of requesters only; other accounts read none");
} finally { await db.close(); }
