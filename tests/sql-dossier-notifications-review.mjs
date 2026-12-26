import { testMandates } from "./artisan-mandate-fixture.mjs";
// Dossier notifications (2026-12-26, migration 20261226110002): recipients of a site dossier, one
// notification per quote sent, reopened offers and repeated attributions, reason given to the removed
// artisan, distinct journal entries. Real migrations on an isolated PGlite.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase } from "./phase2-lot-a-http-harness.mjs";

const db = await freshDatabase();
// PGlite's clock counts milliseconds: a short wait gives each command its own instant, as in production.
for (const name of ["query", "transaction"]) {
  const run = db[name].bind(db);
  db[name] = async (...args) => { await new Promise(done => setTimeout(done, 2)); return run(...args); };
}
const names = ["owner", "creator", "manager", "restricted", "viewer", "client", "artisan", "second", "admin"];
const u = Object.fromEntries(names.map(n => [n, { id: randomUUID() }]));
const one = async (query, args = []) => (await db.query(query, args)).rows[0];
const lines = '[{"label":"Essai","quantity":1,"unit_price_cents":1000}]';
const told = async (job, kind) => (await db.query("select recipient_id,title,body from public.notifications where (intervention_id=$1 or payload->>'reference'=public.intervention_reference($1)) and kind=$2 order by created_at,id", [job, kind])).rows;
const who = rows => rows.map(r => names.find(n => u[n].id === r.recipient_id)).sort();
try {
  for (const n of names)
    await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())",
      [u[n].id, `${n}@example.test`, JSON.stringify({ full_name: n, role: ["artisan", "second"].includes(n) ? "artisan" : "client" })]);
  await testMandates(db, [u.artisan.id, u.second.id]);
  await db.query("update public.profiles set role='admin' where id=$1", [u.admin.id]);
  await db.query("update public.profiles set artisan_approved=true where id=any($1)", [[u.artisan.id, u.second.id]]);
  for (const a of [u.artisan, u.second]) {
    await db.query("insert into public.artisan_profiles(user_id) values($1) on conflict do nothing", [a.id]);
    await db.query("update public.artisan_profiles set company_name='Essai',siret='12345678901234',address='1 rue Essai 97215',postal_codes=array['97215'],categories=array['panel'],application_status='approved',available=true where user_id=$1", [a.id]);
  }
  const org = (await one("insert into public.organizations(name,owner_id) values('Syndic Essai',$1) returning id", [u.owner.id])).id;
  await db.query("insert into public.organization_members(organization_id,user_id,role) values($1,$2,'owner'),($1,$3,'manager'),($1,$4,'manager'),($1,$5,'manager'),($1,$6,'viewer')",
    [org, u.owner.id, u.creator.id, u.manager.id, u.restricted.id, u.viewer.id]);
  const site = (await one("insert into public.sites(organization_id,name,type,address,budget_cents) values($1,'Résidence Essai','syndic','1 rue Victor Hugo',100000) returning id", [org])).id;
  const other = (await one("insert into public.sites(organization_id,name,type,address,budget_cents) values($1,'Autre site','office','2 rue Victor Hugo',100000) returning id", [org])).id;
  // « restricted » manages another site only.
  await db.query("insert into public.organization_member_site_scopes(organization_id,user_id,scope) values($1,$2,'selected')", [org, u.restricted.id]);
  await db.query("insert into public.organization_member_site_grants(organization_id,user_id,site_id,can_write) values($1,$2,$3,true)", [org, u.restricted.id, other]);
  const create = async (client, siteId = null) => (await one("insert into public.interventions(client_id,site_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,status,report_evidence_required) values($1,$2,'panel','Le tableau saute souvent.','1 rue Victor Hugo','97215','Rivière-Salée','scheduled',1000,2000,'requested',false) returning id", [client.id, siteId])).id;

  // 1. Recipients of a site dossier.
  let job = await create(u.creator, site);
  const recipients = async () => (await db.query("select r from public.intervention_requester_recipients($1) r", [job])).rows.map(r => names.find(n => u[n].id === r.r)).sort();
  assert.deepEqual(await recipients(), ["creator", "manager", "owner"]);
  await db.query("update public.interventions set artisan_id=$2,status='assigned',updated_at=now() where id=$1", [job, u.artisan.id]);
  assert.deepEqual(who(await told(job, "mission_assigned")), ["creator", "manager", "owner"]);
  assert.deepEqual(who(await told(job, "mission_received")), ["artisan"]);
  console.log("PASS: a site dossier tells its creator, the owner and the managers with write access, never a member limited to another site or a viewer");

  // 2. Every quote sent is announced once, a new version included.
  const quote = async () => (await one(`insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_cents,total_cents,tax_rate) values($1,$2,'${lines}',1000,85,1085,8.5) returning id`, [job, u.artisan.id])).id;
  const first = await quote();
  await db.query("update public.interventions set status='quoted',updated_at=now() where id=$1", [job]);
  let quotes = await told(job, "quote_received");
  assert.deepEqual(who(quotes), ["creator", "manager", "owner"]);
  assert.ok(quotes.every(r => r.title === "Devis reçu"));
  await db.query("update public.quotes set status='rejected' where id=$1", [first]);
  await quote(); // the dossier stays « quoted »
  quotes = await told(job, "quote_received");
  assert.equal(quotes.length, 6);
  assert.deepEqual(who(quotes.filter(r => r.title === "Nouvelle version du devis")), ["creator", "manager", "owner"]);
  assert.match(quotes.at(-1).body, /nouvelle version du devis est disponible/);
  console.log("PASS: a first quote is announced once and a new version sent on a quoted dossier is announced too");

  // 3. A member who left is no longer told; messages and appointments follow the same recipients.
  await db.query("delete from public.organization_members where organization_id=$1 and user_id=$2", [org, u.creator.id]);
  assert.deepEqual(await recipients(), ["manager", "owner"]);
  await db.query("insert into public.messages(intervention_id,author_id,body) values($1,$2,'Bonjour, je passe demain.')", [job, u.artisan.id]);
  assert.deepEqual(who(await told(job, "message_received")), ["manager", "owner"]);
  await db.query("insert into public.messages(intervention_id,author_id,body) values($1,$2,'Entendu.')", [job, u.manager.id]);
  assert.deepEqual(who(await told(job, "message_received")), ["artisan", "manager", "owner", "owner"]);
  await db.transaction(async tx => {
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [u.artisan.id]);
    await tx.query("insert into public.intervention_appointments(intervention_id,starts_at,ends_at,updated_by) values($1,now()+interval '1 day',now()+interval '1 day 1 hour',$2)", [job, u.artisan.id]);
  });
  assert.deepEqual(who(await told(job, "appointment_saved")), ["manager", "owner"]);
  console.log("PASS: a former member receives nothing more, and the author of a message is never told of their own message");

  // 4. A personal dossier still tells its client alone.
  job = await create(u.client);
  assert.deepEqual(await recipients(), ["client"]);
  const offered = async () => who(await db.query("select recipient_id from public.notifications where kind='mission_offered' and payload->>'offer_id'=$1", [job]).then(r => r.rows));
  assert.deepEqual(await offered(), ["artisan", "second"]);

  // 5. Attribution, reassignment, second attribution to the same artisan, return to the offers.
  const reassign = (to, reason) => asUser(db, u.admin, "select to_jsonb(public.reassign_intervention($1,$2,$3)) v", [job, to, reason]);
  await reassign(u.artisan.id, "Premier artisan disponible");
  await reassign(u.second.id, "Artisan injoignable depuis deux jours");
  await reassign(u.artisan.id, "Retour du premier artisan");
  const received = await told(job, "mission_received");
  assert.deepEqual(who(received), ["artisan", "artisan", "second"]);
  assert.equal((await told(job, "mission_assigned")).length, 3);
  const removed = (await db.query("select recipient_id,body from public.notifications where kind='mission_reassigned' and payload->>'reference'=public.intervention_reference($1) order by created_at,id", [job])).rows;
  assert.deepEqual(who(removed), ["artisan", "second"]);
  assert.match(removed[0].body, /ne vous est plus attribuée\. Motif communiqué par l’exploitant : Artisan injoignable depuis deux jours$/);
  await assert.rejects(reassign(u.artisan.id, "Même artisan"), { code: "P0001", message: "Artisan already assigned" });
  await reassign(null, "Dossier remis en attente");
  await assert.rejects(reassign(null, "Encore en attente"), { code: "P0001", message: "Dossier already waiting" });
  // The client is told that the electrician was removed; no attribution doubles as « Nouveau message ».
  const clientTold = (await db.query("select title,body from public.notifications where recipient_id=$1 and intervention_id=$2 order by created_at,id", [u.client.id, job])).rows;
  assert.deepEqual(clientTold.map(r => r.title), ["Électricien attribué", "Nouvel électricien attribué", "Nouvel électricien attribué", "Électricien retiré de votre demande"]);
  assert.match(clientTold.at(-1).body, /Le motif est indiqué dans les messages du dossier\.$/);
  assert.equal((await told(job, "message_received")).length, 0);
  assert.deepEqual((await db.query("select detail from public.audit_log where intervention_id=$1 and action='admin_reassigned' order by id", [job])).rows.map(r => r.detail.change), ["assigned", "reassigned", "reassigned", "unassigned"]);
  const last = (await one("select detail from public.audit_log where intervention_id=$1 and action='admin_reassigned' order by id desc limit 1", [job])).detail;
  assert.deepEqual(last, { change: "unassigned", from_artisan_id: u.artisan.id, to_artisan_id: null });
  assert.deepEqual((await db.query("select body from public.messages where intervention_id=$1 order by created_at,id", [job])).rows.map(r => r.body.split(" : ")[0]), ["Attribution", "Réaffectation", "Réaffectation", "Remise en attente"]);
  // The reopened offer is announced again, except to the artisan who has just been removed.
  assert.deepEqual(await offered(), ["artisan", "second", "second"]);
  const reopened = (await db.query("select title from public.notifications where kind='mission_offered' and payload->>'offer_id'=$1 order by created_at,id", [job])).rows.map(r => r.title);
  assert.equal(reopened.at(-1), "Demande de nouveau disponible");
  // The reason of one reassignment never leaks into a later, unrelated removal.
  await reassign(u.second.id, "Nouvelle attribution");
  await asUser(db, u.client, "select to_jsonb(public.intervention_action($1,'cancel')) v", [job]);
  assert.equal((await one("select current_setting('app.reassign_reason',true) v")).v ?? "", "");
  console.log("PASS: each attribution is announced, the removed artisan reads the reason, the journal tells the three actions apart and a reopened offer is proposed again");

  // 6. Commands of the dossier exits now tell every requester.
  job = await create(u.manager, site);
  await db.query("update public.interventions set artisan_id=$2,status='assigned',updated_at=now() where id=$1", [job, u.artisan.id]);
  await asUser(db, u.artisan, "select public.release_mission($1,'Je suis retenu ailleurs.') v", [job]);
  const released = (await db.query("select recipient_id from public.notifications where intervention_id=$1 and title='Électricien indisponible'", [job])).rows;
  assert.deepEqual(who(released), ["manager", "owner"]);
  console.log("PASS: a mission given back is announced to the managers of the site");

  // 7. One event, one notification per person, whatever else the command writes (20261226110101).
  const inbox = async (person, id) => (await db.query("select kind,title,body from public.notifications where recipient_id=$1 and intervention_id=$2 order by created_at,id", [person.id, id])).rows;
  job = await create(u.manager, site);
  await asUser(db, u.admin, "select to_jsonb(public.admin_close_intervention($1,'Demande en double')) v", [job]);
  assert.deepEqual((await inbox(u.manager, job)).map(r => r.title), ["Demande clôturée"], "a request closed before any attribution is announced once");
  job = await create(u.manager, site);
  await reassign(u.artisan.id, "Artisan disponible");
  await quote();
  await db.query("update public.interventions set status='quoted',updated_at=now() where id=$1", [job]);
  const sent = (await one("select id from public.quotes where intervention_id=$1 and status='sent'", [job])).id;
  await asUser(db, u.manager, "select to_jsonb(public.reject_intervention_quote($1,$2,'Trop cher')) v", [job, sent]);
  assert.deepEqual((await inbox(u.artisan, job)).map(r => r.kind), ["mission_received", "quote_rejected"], "a refused quote is one notification for the artisan");
  assert.match((await inbox(u.artisan, job)).at(-1).body, /Le motif est indiqué dans les messages du dossier\.$/);
  // The other managers, who are not told of the refusal itself, still learn of the message.
  assert.equal((await inbox(u.owner, job)).at(-1).kind, "message_received");
  const before = { owner: (await inbox(u.owner, job)).length, artisan: (await inbox(u.artisan, job)).length };
  await asUser(db, u.admin, "select to_jsonb(public.admin_close_intervention($1,'Dossier en double')) v", [job]);
  assert.equal((await one("select body from public.messages where intervention_id=$1 order by created_at desc limit 1", [job])).body, "Clôture par l’administration : Dossier en double");
  const closed = { owner: (await inbox(u.owner, job)).slice(before.owner), artisan: (await inbox(u.artisan, job)).slice(before.artisan) };
  assert.deepEqual([closed.owner.map(r => r.title), closed.artisan.map(r => r.title)], [["Demande clôturée"], ["Mission annulée"]]);
  assert.match(closed.artisan[0].body, /annulée par l’administration\. Le motif est indiqué/);

  // The owner who must approve a quote is told once, by the approval request.
  await asUser(db, u.owner, "select to_jsonb(public.set_approval_rule($1,500,'owner',true)) v", [site]);
  job = await create(u.manager, site);
  await db.query("update public.interventions set artisan_id=$2,status='assigned',updated_at=now() where id=$1", [job, u.artisan.id]);
  await quote();
  assert.deepEqual((await inbox(u.owner, job)).map(r => r.kind), ["mission_assigned", "approval_requested"]);
  assert.deepEqual((await inbox(u.manager, job)).map(r => r.kind), ["mission_assigned", "quote_received"]);
  console.log("PASS: a refusal, an attribution, a closure and a quote to approve give one notification per person, and the reason stays readable in the thread");
} finally { await db.close(); }
