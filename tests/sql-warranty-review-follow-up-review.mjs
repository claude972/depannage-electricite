// Warranty and reviews (2026-12-26, migration 20261226110004): who may ask, who is told, what the
// administration and the artisan read. Real migrations on an isolated PGlite; the commercial gate of
// the warranty is forced open here (it has its own review).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase } from "./phase2-lot-a-http-harness.mjs";

const db = await freshDatabase();
const names = ["owner", "creator", "manager", "viewer", "client", "stranger", "artisan", "other", "admin", "moderator"];
const u = Object.fromEntries(names.map(n => [n, { id: randomUUID() }]));
const one = async (query, args = []) => (await db.query(query, args)).rows[0];
const who = rows => rows.map(r => names.find(n => u[n].id === r.recipient_id)).sort();
const notes = async (kind, subject = null) => (await db.query("select recipient_id,title,body,intervention_id,payload from public.notifications where kind=$1 and ($2::text is null or payload->>'subject'=$2) order by created_at,id", [kind, subject])).rows;
const refused = (promise, pattern) => assert.rejects(promise, error => { assert.match(`${error.code} ${error.message}`, pattern); return true; });
try {
  for (const n of names)
    await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())",
      [u[n].id, `${n}@example.test`, JSON.stringify({ full_name: `Compte ${n}`, role: ["artisan", "other"].includes(n) ? "artisan" : "client" })]);
  await db.query("update public.profiles set role='admin' where id=$1", [u.admin.id]);
  await db.query("update public.profiles set artisan_approved=true where id=any($1)", [[u.artisan.id, u.other.id]]);
  await db.query("insert into public.platform_operator_grants(user_id,scope,status,granted_by) values($1,'reviews_moderate','active',$2)", [u.moderator.id, u.admin.id]);
  await db.exec("create or replace function public.warranty_requests_enabled() returns boolean language sql stable as $$select true$$");
  const org = (await one("insert into public.organizations(name,owner_id) values('Syndic Essai',$1) returning id", [u.owner.id])).id;
  await db.query("insert into public.organization_members(organization_id,user_id,role) values($1,$2,'owner'),($1,$3,'manager'),($1,$4,'manager'),($1,$5,'viewer')", [org, u.owner.id, u.creator.id, u.manager.id, u.viewer.id]);
  const site = (await one("insert into public.sites(organization_id,name,type,address,budget_cents) values($1,'Résidence Essai','syndic','1 rue Victor Hugo',100000) returning id", [org])).id;
  await db.exec("set session_replication_role = replica");
  const paid = async (client, siteId = null) => (await one("insert into public.interventions(client_id,artisan_id,site_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,status,completed_at,paid_at,report_evidence_required) values($1,$2,$3,'panel','Le tableau saute souvent.','1 rue Victor Hugo','97215','Rivière-Salée','scheduled',1000,2000,'paid',now(),now(),false) returning id", [client.id, u.artisan.id, siteId])).id;
  const siteJob = await paid(u.creator, site), personal = await paid(u.client);
  await db.exec("set session_replication_role = origin");
  // The creator has left the organisation: the dossier must not be orphaned.
  await db.query("delete from public.organization_members where organization_id=$1 and user_id=$2", [org, u.creator.id]);
  const TEXT = "La prise posée ne fonctionne plus depuis hier.";

  // 1. Who may ask for the warranty and leave the review.
  for (const actor of [u.viewer, u.creator, u.stranger, u.artisan])
    await refused(asUser(db, actor, "select to_jsonb(public.request_warranty($1,$2)) v", [siteJob, TEXT]), /42501/);
  const siteCase = await asUser(db, u.manager, "select to_jsonb(public.request_warranty($1,$2)) v", [siteJob, TEXT]);
  assert.equal(siteCase.client_id, u.manager.id);
  await refused(asUser(db, u.stranger, "select to_jsonb(public.request_warranty($1,$2)) v", [personal, TEXT]), /42501/);
  const ownCase = await asUser(db, u.client, "select to_jsonb(public.request_warranty($1,$2)) v", [personal, TEXT]);
  await refused(asUser(db, u.viewer, "select to_jsonb(public.submit_review($1,4,'Bien')) v", [siteJob]), /42501/);
  const review = await asUser(db, u.owner, "select to_jsonb(public.submit_review($1,2,'Travail à reprendre.')) v", [siteJob]);
  await refused(asUser(db, u.manager, "select to_jsonb(public.submit_review($1,5,'Parfait')) v", [siteJob]), /23505/);
  console.log("PASS: a manager of the site asks for the warranty and leaves the single review after the creator has left; viewers, strangers and the artisan are refused");

  // 2. A new warranty request alerts the administration and the artisan, once each.
  let rows = await notes("warranty_updated", "warranty_requested");
  assert.deepEqual(who(rows), ["admin", "admin", "artisan", "artisan"]);
  assert.ok(rows.every(r => r.intervention_id !== null && !/prise posée/.test(r.body)));
  // The answer goes to every requester of the dossier and to the artisan.
  await asUser(db, u.admin, "select to_jsonb(public.resolve_warranty($1,'reviewing','Un artisan reviendra contrôler.',$2::timestamptz)) v", [siteCase.id, siteCase.updated_at]);
  rows = (await notes("warranty_updated")).filter(r => r.intervention_id === siteJob && r.payload.subject !== "warranty_requested");
  assert.deepEqual(who(rows), ["artisan", "manager", "owner"]);
  assert.equal(rows.find(r => r.recipient_id === u.artisan.id).title, "Réponse à une demande de garantie");
  const parties = await asUser(db, u.admin, "select public.admin_warranty_parties($1) v", [[siteCase.id, ownCase.id]]);
  const mine = parties.find(p => p.case_id === ownCase.id);
  assert.deepEqual([mine.intervention_id, mine.client_name, mine.artisan_name, /^INT-[0-9A-F]{6}$/.test(mine.reference)], [personal, "Compte client", "Compte artisan", true]);
  assert.equal(parties.find(p => p.case_id === siteCase.id).requested_by_name, "Compte manager");
  for (const actor of [u.manager, u.artisan])
    assert.deepEqual(await asUser(db, actor, "select public.admin_warranty_parties($1) v", [[siteCase.id]]), []);
  console.log("PASS: a warranty request alerts the administration and the artisan, its answer reaches the site managers and the artisan, and the administration reads dossier and parties");

  // 3. Review, contestation, decision, restoration: the artisan is told at each step, once.
  rows = await notes("review_updated", "review_received");
  assert.deepEqual(who(rows), ["artisan"]);
  assert.match(rows[0].body, /2 sur 5/); assert.doesNotMatch(rows[0].body, /reprendre/);
  const contest = await asUser(db, u.artisan, "select public.platform_contest_review($1,$2,'Le client parle d’un autre chantier.') v", [randomUUID(), review.id]);
  rows = await notes("review_updated", "review_contested");
  assert.deepEqual(who(rows), ["admin", "moderator"]);
  assert.ok(rows.every(r => r.intervention_id === null));
  let counts = (await asUser(db, u.admin, "select public.admin_dashboard_snapshot() v")).counts;
  assert.deepEqual([counts.open_warranties, counts.open_contestations], [1, 1]);
  await asUser(db, u.moderator, "select public.platform_decide_contestation($1,'upheld','Avis sans rapport avec ce chantier.',1) v", [contest.contestation.id]);
  rows = await notes("review_updated", "contestation_decided");
  assert.deepEqual(who(rows), ["artisan"]);
  assert.equal(rows[0].title, "Contestation retenue");
  assert.match(rows[0].body, /l’avis est masqué\. Décision de la plateforme : Avis sans rapport avec ce chantier\.$/);
  let view = await asUser(db, u.artisan, "select public.artisan_review_follow_up($1) v", [siteJob]);
  assert.deepEqual([view.review.hidden, view.review.rating, view.review.body, view.contestations[0].status, view.contestations[0].decision_note], [true, null, null, "upheld", "Avis sans rapport avec ce chantier."]);
  await refused(asUser(db, u.other, "select public.artisan_review_follow_up($1) v", [siteJob]), /42501/);
  const moderation = await one("select version from public.platform_review_moderation where review_id=$1", [review.id]);
  await asUser(db, u.moderator, "select public.platform_moderate_review($1,'restore','Rétabli après vérification.',$2) v", [review.id, moderation.version]);
  rows = await notes("review_updated", "review_restored");
  assert.deepEqual(who(rows), ["artisan"]);
  view = await asUser(db, u.artisan, "select public.artisan_review_follow_up($1) v", [siteJob]);
  assert.deepEqual([view.review.hidden, view.review.rating, view.review.restored_at !== null], [false, 2, true]);
  assert.equal((await notes("review_updated")).filter(r => r.recipient_id === u.artisan.id).length, 3);
  counts = (await asUser(db, u.admin, "select public.admin_dashboard_snapshot() v")).counts;
  assert.deepEqual([counts.open_warranties, counts.open_contestations], [1, 0]);
  console.log("PASS: the artisan is told of the review, of the decision and of the restoration, reads the decision while the review is hidden, and the dashboard counts what waits");

  // A contestation dismissed while the review is hidden by an earlier moderation: no false « reste publié ».
  const again = await asUser(db, u.artisan, "select public.platform_contest_review($1,$2,'Je maintiens que cet avis est faux.') v", [randomUUID(), review.id]);
  const visible = await one("select version from public.platform_review_moderation where review_id=$1", [review.id]);
  await asUser(db, u.moderator, "select public.platform_moderate_review($1,'hide','Masqué le temps de vérifier.',$2) v", [review.id, visible.version]);
  await asUser(db, u.moderator, "select public.platform_decide_contestation($1,'dismissed','Aucun élément nouveau fourni.',1) v", [again.contestation.id]);
  rows = await notes("review_updated", "contestation_decided");
  assert.equal(rows.length, 2);
  assert.match(rows[1].body, / est rejetée\. Décision de la plateforme/);
  assert.doesNotMatch(rows[1].body, /reste publié/);

  // The corrective dossier of a site is matched on the site: here it was created by the owner, while
  // the warranty was requested by a manager. A personal dossier still requires the same client.
  const later = async (client, siteId) => { await db.exec("set session_replication_role = replica"); const id = (await one("insert into public.interventions(client_id,site_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,status,created_at,report_evidence_required) values($1,$2,'panel','Reprise du tableau.','1 rue Victor Hugo','97215','Rivière-Salée','scheduled',1000,2000,'requested',now()+interval '1 hour',false) returning id", [client.id, siteId])).id; await db.exec("set session_replication_role = origin"); return id; };
  const corrective = await later(u.owner, site), foreign = await later(u.stranger, null);
  const offered = await asUser(db, u.admin, "select public.read_warranty_corrective_intervention($1) v", [siteCase.id]);
  assert.deepEqual(offered.candidates.map(c => c.id), [corrective]);
  const linked = await asUser(db, u.admin, "select public.link_warranty_corrective_intervention($1,$2) v", [siteCase.id, corrective]);
  assert.equal(linked.link.id, corrective);
  await asUser(db, u.admin, "select to_jsonb(public.resolve_warranty($1,'reviewing','À vérifier sur place.',$2::timestamptz)) v", [ownCase.id, ownCase.updated_at]);
  assert.deepEqual((await asUser(db, u.admin, "select public.read_warranty_corrective_intervention($1) v", [ownCase.id])).candidates, []);
  await refused(asUser(db, u.admin, "select public.link_warranty_corrective_intervention($1,$2) v", [ownCase.id, foreign]), /22023/);
  console.log("PASS: a dismissed contestation never says that a hidden review is published, and a corrective dossier is matched on the site");

  // 4. The two kinds can be muted like the others.
  await asUser(db, u.artisan, "select public.save_notification_preferences(array['review_updated','team_updated'],false,false,false,0) v");
  await refused(asUser(db, u.artisan, "select public.save_notification_preferences(array['unknown_kind'],false,false,false,1) v"), /22023/);
  console.log("PASS: the new notification kinds are accepted by the preferences command");
} finally { await db.close(); }
