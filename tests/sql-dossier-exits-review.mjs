// Dossier exits (2026-12-26): release by the artisan, late cancellation by the client, reassignment
// and closure by the administrator. Real migrations on an isolated PGlite; no provider is called.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase } from "./phase2-lot-a-http-harness.mjs";

const db = await freshDatabase();
const [client, artisan, other, admin] = [1, 2, 3, 4].map(() => ({ id: randomUUID() }));
const one = async (query, args = []) => (await db.query(query, args)).rows[0];
const lines = '[{"label":"Essai","quantity":1,"unit_price_cents":1000}]';
// Fixtures are written without triggers; every command under test runs with all of them.
async function fixture(status, { quote = null, amendment = false, stage = "planned" } = {}) {
  await db.exec("set session_replication_role = replica");
  const job = (await one("insert into public.interventions(client_id,artisan_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,status,travel_stage,report_evidence_required) values($1,$2,'panel','Le tableau saute souvent.','1 rue Victor Hugo','97215','Rivière-Salée','scheduled',1000,2000,$3,$4,false) returning id",
    [client.id, status === "requested" ? null : artisan.id, status, stage])).id;
  let quoteId = null;
  if (quote) quoteId = (await one(`insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_cents,total_cents,tax_rate,status,accepted_at) values($1,$2,'${lines}',1000,85,1085,8.5,$3,case when $3='accepted' then now() end) returning id`, [job, artisan.id, quote])).id;
  if (amendment) await db.query(`insert into public.quote_amendments(intervention_id,base_quote_id,artisan_id,version,reason,lines,subtotal_cents,tax_rate,tax_cents,total_cents) values($1,$2,$3,1,'Essai','${lines}',1000,8.5,85,1085)`, [job, quoteId, artisan.id]);
  if (status !== "requested") await db.query("insert into public.intervention_appointments(intervention_id,starts_at,ends_at,updated_by) values($1,now()+interval '1 day',now()+interval '1 day 1 hour',$2)", [job, artisan.id]);
  await db.exec("set session_replication_role = origin");
  return job;
}
const state = async job => ({
  ...(await one("select status,artisan_id,travel_stage from public.interventions where id=$1", [job])),
  quotes: (await db.query("select status from public.quotes where intervention_id=$1 order by created_at", [job])).rows.map(r => r.status),
  amendments: (await db.query("select status from public.quote_amendments where intervention_id=$1", [job])).rows.map(r => r.status),
  appointments: (await one("select count(*)::int n from public.intervention_appointments where intervention_id=$1", [job])).n,
});
const refused = (promise, pattern) => assert.rejects(promise, error => { assert.match(`${error.code} ${error.message}`, pattern); return true; });
try {
  for (const [user, role] of [[client, "client"], [artisan, "artisan"], [other, "artisan"], [admin, "client"]])
    await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())",
      [user.id, `${user.id}@example.test`, JSON.stringify({ full_name: "Essai", role })]);
  await db.query("update public.profiles set role='admin' where id=$1", [admin.id]);
  await db.query("update public.profiles set artisan_approved=true where id=any($1)", [[artisan.id, other.id]]);

  // 1. The artisan gives a mission back before the quote is accepted.
  let job = await fixture("quoted", { quote: "sent" });
  await refused(asUser(db, other, "select public.release_mission($1,'Motif') v", [job]), /42501/);
  await refused(asUser(db, artisan, "select public.release_mission($1,'  ') v", [job]), /22023/);
  await asUser(db, artisan, "select public.release_mission($1,' Je suis retenu sur un autre chantier. ') v", [job]);
  assert.deepEqual(await state(job), { status: "requested", artisan_id: null, travel_stage: "planned", quotes: ["rejected"], amendments: [], appointments: 0 });
  assert.equal((await one("select reason from public.mission_declines where intervention_id=$1 and artisan_id=$2", [job, artisan.id])).reason, "Je suis retenu sur un autre chantier.");
  assert.equal((await one("select public.mission_eligible($1,$2) v", [job, artisan.id])).v, false);
  const told = (await db.query("select recipient_id,kind,title,body from public.notifications where intervention_id=$1 and title='Électricien indisponible'", [job])).rows;
  assert.equal(told.length, 1); assert.equal(told[0].recipient_id, client.id);
  assert.doesNotMatch(told[0].body, /chantier/); // the reason stays private
  assert.equal((await one("select count(*)::int n from public.audit_log where intervention_id=$1 and action='mission_released'", [job])).n, 1);
  job = await fixture("accepted", { quote: "accepted" });
  await refused(asUser(db, artisan, "select public.release_mission($1,'Motif') v", [job]), /Mission can no longer be released/);
  console.log("PASS: release_mission reopens the offer, excludes the artisan, tells the client, and stops once the quote is accepted");

  // 2. The client cancels after acceptance, until the artisan has left.
  job = await fixture("accepted", { quote: "accepted", amendment: true });
  await asUser(db, client, "select to_jsonb(public.intervention_action($1,'cancel')) v", [job]);
  assert.deepEqual(await state(job), { status: "cancelled", artisan_id: artisan.id, travel_stage: "planned", quotes: ["rejected"], amendments: ["withdrawn"], appointments: 0 });
  assert.equal((await one("select count(*)::int n from public.notifications where intervention_id=$1 and recipient_id=$2 and kind='mission_cancelled'", [job, artisan.id])).n, 1);
  job = await fixture("accepted", { quote: "accepted", stage: "en_route" });
  for (const actor of [client, artisan])
    await refused(asUser(db, actor, "select public.save_intervention_appointment($1,now()+interval '1 day',now()+interval '2 days','',0)", [job]), /appointment_trip_started/);
  await refused(asUser(db, client, "select to_jsonb(public.intervention_action($1,'cancel')) v", [job]), /Artisan already on the way/);
  job = await fixture("in_progress", { quote: "accepted" });
  await refused(asUser(db, client, "select to_jsonb(public.intervention_action($1,'cancel')) v", [job]), /Invalid transition/);
  job = await fixture("quoted", { quote: "sent" });
  await asUser(db, client, "select to_jsonb(public.intervention_action($1,'cancel')) v", [job]);
  assert.deepEqual((await state(job)).quotes, ["rejected"]);
  console.log("PASS: client cancellation reaches « accepted » while the artisan has not left, and still stops afterwards");

  // 3. The administrator reassigns an accepted dossier.
  job = await fixture("accepted", { quote: "accepted", amendment: true, stage: "en_route" });
  await refused(asUser(db, client, "select to_jsonb(public.reassign_intervention($1,null,'Motif')) v", [job]), /42501/);
  await asUser(db, admin, "select to_jsonb(public.reassign_intervention($1,null,'Artisan injoignable')) v", [job]);
  assert.deepEqual(await state(job), { status: "requested", artisan_id: null, travel_stage: "planned", quotes: ["rejected"], amendments: ["withdrawn"], appointments: 0 });
  job = await fixture("in_progress", { quote: "accepted" });
  await refused(asUser(db, admin, "select to_jsonb(public.reassign_intervention($1,null,'Motif')) v", [job]), /22023/);
  console.log("PASS: reassignment reaches « accepted » and rejects the accepted quote");

  // 4. The administrator closes any dossier that is neither paid nor cancelled.
  for (const status of ["requested", "assigned", "quoted", "accepted", "in_progress", "completed"]) {
    job = await fixture(status, status === "requested" || status === "assigned" ? {} : { quote: status === "quoted" ? "sent" : "accepted", amendment: status === "in_progress" });
    await refused(asUser(db, client, "select to_jsonb(public.admin_close_intervention($1,'Motif')) v", [job]), /42501/);
    await refused(asUser(db, admin, "select to_jsonb(public.admin_close_intervention($1,'')) v", [job]), /22023/);
    const closed = await asUser(db, admin, "select to_jsonb(public.admin_close_intervention($1,'Client injoignable depuis un mois')) v", [job]);
    assert.equal(closed.status, "cancelled");
    const after = await state(job);
    assert.equal(after.status, "cancelled"); assert.equal(after.appointments, 0);
    assert.ok(after.quotes.every(s => s === "rejected") && after.amendments.every(s => s === "withdrawn"), status);
    assert.equal((await one("select body from public.messages where intervention_id=$1 and author_id=$2", [job, admin.id])).body, "Clôture par l’administration : Client injoignable depuis un mois");
    assert.equal((await one("select count(*)::int n from public.notifications where intervention_id=$1 and recipient_id=$2 and title='Demande clôturée'", [job, client.id])).n, 1);
    assert.equal((await one("select count(*)::int n from public.audit_log where intervention_id=$1 and action='admin_closed'", [job])).n, 1);
    await refused(asUser(db, admin, "select to_jsonb(public.admin_close_intervention($1,'Encore')) v", [job]), /Dossier already closed/);
    // The rejected quote no longer blocks a new one (quotes_active_one) nor counts as accepted.
    assert.equal((await one("select count(*)::int n from public.quotes where intervention_id=$1 and status in ('sent','accepted')", [job])).n, 0);
  }
  job = await fixture("paid", { quote: "accepted" });
  await refused(asUser(db, admin, "select to_jsonb(public.admin_close_intervention($1,'Motif')) v", [job]), /Dossier already closed/);
  job = await fixture("completed", { quote: "accepted" });
  await db.exec("set session_replication_role = replica");
  await db.query("insert into public.payments(quote_id,session_id,total_cents) select id,'cs_test_essai',total_cents from public.quotes where intervention_id=$1", [job]);
  await db.exec("set session_replication_role = origin");
  await refused(asUser(db, admin, "select to_jsonb(public.admin_close_intervention($1,'Motif')) v", [job]), /Payment exists for dossier/);
  assert.equal((await state(job)).status, "completed");
  await refused(asUser(db, admin, "select to_jsonb(public.admin_close_intervention($1,'Motif')) v", [randomUUID()]), /P0002/);
  // A financial record keeps freezing the dossier: the guards are not bypassed by the new commands.
  job = await fixture("completed", { quote: "accepted" });
  await db.exec("set session_replication_role = replica");
  await db.query("insert into public.on_site_receipts(intervention_id,quote_id,actor_id,amount_cents,amendments) select intervention_id,id,$2,total_cents,'[]' from public.quotes where intervention_id=$1", [job, artisan.id]);
  await db.exec("set session_replication_role = origin");
  await refused(asUser(db, admin, "select to_jsonb(public.admin_close_intervention($1,'Motif')) v", [job]), /Declared receipt freezes/);
  assert.deepEqual((await state(job)).quotes, ["accepted"]);
  console.log("PASS: admin_close_intervention closes every unpaid stage with its reason, tells both parties, and refuses paid dossiers and existing payments");

  // 5. The refusal of an offer can name the artisan's own limit.
  assert.equal(await asUser(db, client, "select public.artisan_capacity_reached() v"), null);
  await db.query("insert into public.artisan_profiles(user_id) values($1) on conflict do nothing", [other.id]);
  assert.equal(await asUser(db, other, "select public.artisan_capacity_reached() v"), null);
  await db.exec("set session_replication_role = replica");
  await db.query("update public.interventions set artisan_id=$1,status='assigned' where id in (select id from public.interventions where status='cancelled' limit 3)", [other.id]);
  await db.exec("set session_replication_role = origin");
  assert.equal(await asUser(db, other, "select public.artisan_capacity_reached() v"), 3);
  await db.query("update public.artisan_profiles set capacity_limit=4 where user_id=$1", [other.id]);
  assert.equal(await asUser(db, other, "select public.artisan_capacity_reached() v"), null);
  console.log("PASS: artisan_capacity_reached names the limit only when the artisan's own missions fill it");
} finally { await db.close(); }
