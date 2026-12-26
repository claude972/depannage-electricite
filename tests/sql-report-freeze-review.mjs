// Work report frozen after signature, settlement or during a dispute (2026-12-26); dated addendum
// instead. Real migrations on an isolated PGlite.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase } from "./phase2-lot-a-http-harness.mjs";

const db = await freshDatabase();
const [client, artisan, stranger] = [1, 2, 3].map(() => ({ id: randomUUID() }));
const one = async (query, args = []) => (await db.query(query, args)).rows[0];
const refused = (promise, pattern) => assert.rejects(promise, error => { assert.match(`${error.code} ${error.message}`, pattern); return true; });
async function dossier(status) {
  await db.exec("set session_replication_role = replica");
  const job = (await one("insert into public.interventions(client_id,artisan_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,status,report_evidence_required) values($1,$2,'panel','Le tableau saute souvent.','1 rue Victor Hugo','97215','Rivière-Salée','scheduled',1000,2000,$3,false) returning id", [client.id, artisan.id, status])).id;
  await db.exec("set session_replication_role = origin");
  return job;
}
const save = (job, summary, command = randomUUID()) => asUser(db, artisan, "select to_jsonb(public.save_intervention_report($1,$2,'[]'::jsonb,'Jean Essai',$3)) v", [job, summary, command]);
const lock = (user, job) => asUser(db, user, "select public.intervention_report_lock($1) v", [job]);
const addendum = (user, job, body, command = randomUUID()) => asUser(db, user, "select public.add_intervention_report_addendum($1,$2,$3) v", [job, command, body]);
try {
  for (const [user, role] of [[client, "client"], [artisan, "artisan"], [stranger, "client"]])
    await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())", [user.id, `${user.id}@example.test`, JSON.stringify({ full_name: "Essai", role })]);
  await db.query("update public.profiles set artisan_approved=true where id=$1", [artisan.id]);

  // Before any signature the report stays editable.
  let job = await dossier("completed");
  const first = randomUUID();
  await save(job, "Remplacement du disjoncteur principal.", first);
  const edited = await save(job, "Remplacement du disjoncteur principal et essais.");
  assert.equal(await lock(artisan, job), null);
  await refused(addendum(artisan, await dossier("in_progress"), "Complément avant la fin des travaux."), /report_addendum_unavailable/);

  // Signed by the client: frozen, the signed text is kept and readable by both parties.
  await asUser(db, client, "select public.sign_intervention_report($1,$2,true,'Claire Essai') v", [job, edited.report_revision]);
  assert.equal(await lock(artisan, job), "signed"); assert.equal(await lock(client, job), "signed");
  await refused(lock(stranger, job), /42501/);
  await refused(save(job, "Texte réécrit après la signature."), /report_locked_signed/);
  const kept = await one("select summary,report_revision from public.intervention_reports where intervention_id=$1", [job]);
  assert.deepEqual([kept.summary, kept.report_revision], ["Remplacement du disjoncteur principal et essais.", edited.report_revision], "signature still matches the report");
  for (const user of [client, artisan])
    assert.equal(await asUser(db, user, "select report_snapshot->>'summary' v from public.intervention_report_receipts where intervention_id=$1", [job]), "Remplacement du disjoncteur principal et essais.");
  assert.equal(await asUser(db, stranger, "select count(*)::int v from public.intervention_report_receipts where intervention_id=$1", [job]), 0);
  console.log("PASS: a signed report is refused for rewriting; the signed text stays readable by both parties only");

  // Dated addendum: append-only, idempotent, the client is told, the signature is untouched.
  const command = randomUUID();
  const added = await addendum(artisan, job, "  Le différentiel a été contrôlé une seconde fois le lendemain.  ", command);
  assert.equal(added.body, "Le différentiel a été contrôlé une seconde fois le lendemain.");
  assert.deepEqual(await addendum(artisan, job, "Le différentiel a été contrôlé une seconde fois le lendemain.", command), added);
  await refused(addendum(artisan, job, "Un autre texte avec le même identifiant.", command), /Command conflict/);
  await refused(addendum(client, job, "Le client ne peut pas compléter le compte rendu."), /42501/);
  await refused(addendum(artisan, job, "court"), /22023/);
  assert.equal((await one("select count(*)::int n from public.intervention_report_addenda where intervention_id=$1", [job])).n, 1);
  const told = (await db.query("select recipient_id,body from public.notifications where intervention_id=$1 and title='Complément au compte rendu'", [job])).rows;
  assert.equal(told.length, 1); assert.equal(told[0].recipient_id, client.id);
  assert.equal(await asUser(db, client, "select count(*)::int v from public.intervention_report_addenda where intervention_id=$1", [job]), 1);
  assert.equal(await asUser(db, stranger, "select count(*)::int v from public.intervention_report_addenda where intervention_id=$1", [job]), 0);
  assert.equal(await lock(artisan, job), "signed");
  for (const role of ["anon", "authenticated"]) assert.equal((await one("select has_table_privilege($1,'public.intervention_report_addenda','insert,update,delete') v", [role])).v, false);
  console.log("PASS: a dated addendum is appended once, notified to the client, and written only through its command");

  // Settled without signature: frozen too. A retry of a save that had succeeded still answers.
  job = await dossier("completed");
  const before = randomUUID();
  const saved = await save(job, "Recherche de panne sur le circuit des prises.", before);
  await db.exec("set session_replication_role = replica");
  await db.query("update public.interventions set status='paid',paid_at=now() where id=$1", [job]);
  await db.exec("set session_replication_role = origin");
  assert.equal(await lock(artisan, job), "paid");
  await refused(save(job, "Texte réécrit après le règlement."), /report_locked_paid/);
  assert.equal((await save(job, "Recherche de panne sur le circuit des prises.", before)).report_revision, saved.report_revision);
  assert.equal((await addendum(artisan, job, "Complément ajouté après le règlement du dossier.")).intervention_id, job);
  // This client signed nothing: the notice does not speak of a signature.
  const unsigned = (await one("select body from public.notifications where intervention_id=$1 and title='Complément au compte rendu'", [job])).body;
  assert.doesNotMatch(unsigned, /signé/); assert.match(unsigned, /complément daté/);
  assert.match(told[0].body, /Le compte rendu que vous avez signé reste inchangé/);
  // An older dossier settled without any report: nothing to freeze, the first report is accepted once.
  const old = await dossier("paid");
  assert.equal(await lock(artisan, old), null);
  await save(old, "Compte rendu écrit après le règlement.");
  assert.equal(await lock(artisan, old), "paid");
  await refused(save(old, "Une seconde écriture est refusée."), /report_locked_paid/);

  // Dispute under review: nothing is written, not even an addendum; closed, the addendum reopens.
  await db.exec("set session_replication_role = replica");
  const quote = (await one("insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_cents,total_cents,tax_rate,status) values($1,$2,'[{\"label\":\"Essai\",\"quantity\":1,\"unit_price_cents\":1000}]',1000,85,1085,8.5,'accepted') returning id", [job, artisan.id])).id;
  const payment = (await one("insert into public.payments(quote_id,session_id,total_cents,status) values($1,'cs_test_essai',1085,'paid') returning id", [quote])).id;
  const dispute = (await one("insert into public.platform_disputes(request_id,payment_id,intervention_id,origin,subject,description,content_fingerprint,status,opened_by) values($1,$2,$3,'client','Travail contesté','Le disjoncteur saute encore.',repeat('a',32),'under_review',$4) returning id", [randomUUID(), payment, job, client.id])).id;
  await db.exec("set session_replication_role = origin");
  assert.equal(await lock(artisan, job), "dispute");
  await refused(save(job, "Texte réécrit pendant le litige."), /report_locked_dispute/);
  await refused(addendum(artisan, job, "Complément écrit pendant l’examen du litige."), /report_locked_dispute/);
  await db.exec("set session_replication_role = replica");
  await db.query("update public.platform_disputes set status='closed' where id=$1", [dispute]);
  await db.exec("set session_replication_role = origin");
  assert.equal(await lock(artisan, job), "paid");
  console.log("PASS: a settled report and a report under dispute are frozen; an identical retry still answers");
} finally { await db.close(); }
