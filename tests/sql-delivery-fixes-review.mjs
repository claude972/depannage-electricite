// Delivery fixes of 2026-12-24: completion waits for a pending amendment, a warranty answer reaches
// the client once, and the client search ignores accents. Real migrations on an isolated PGlite.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase } from "./phase2-lot-a-http-harness.mjs";

const db = await freshDatabase();
const [client, artisan, admin] = [randomUUID(), randomUUID(), randomUUID()].map(id => ({ id }));
const one = async (query, args = []) => (await db.query(query, args)).rows[0];
try {
  for (const [user, role] of [[client, "client"], [artisan, "artisan"], [admin, "client"]])
    await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())",
      [user.id, `${user.id}@example.test`, JSON.stringify({ full_name: "Essai", role })]);
  await db.query("update public.profiles set role='admin' where id=$1", [admin.id]);
  const job = (await one("insert into public.interventions(client_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents) values($1,'panel','Le tableau saute souvent.','1 rue Victor Hugo','97215','Rivière-Salée','scheduled',1000,2000) returning id", [client.id])).id;

  for (const [needle, total] of [["riviere", 1], ["Rivière", 1], ["electrique", 1], ["Trinité", 0]])
    assert.equal((await asUser(db, client, "select public.client_intervention_search('all',$1) v", [needle])).total, total, needle);

  await db.exec("set session_replication_role = replica");
  await db.query("update public.interventions set status='in_progress', artisan_id=$2, report_evidence_required=false where id=$1", [job, artisan.id]);
  const quote = (await one("insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_cents,total_cents,tax_rate,status) values($1,$2,'[{\"label\":\"Essai\",\"quantity\":1,\"unit_price_cents\":1000}]',1000,85,1085,8.5,'accepted') returning id", [job, artisan.id])).id;
  await db.query("insert into public.quote_amendments(intervention_id,base_quote_id,artisan_id,version,reason,lines,subtotal_cents,tax_rate,tax_cents,total_cents) values($1,$2,$3,1,'Essai','[{\"label\":\"Essai\",\"quantity\":1,\"unit_price_cents\":1000}]',1000,8.5,85,1085)", [job, quote, artisan.id]);
  await db.exec("set session_replication_role = origin");
  await assert.rejects(db.query("update public.interventions set status='completed' where id=$1", [job]), /amendment_pending/);
  await db.exec("set session_replication_role = replica");
  await db.query("update public.quote_amendments set status='withdrawn' where intervention_id=$1", [job]);
  await db.exec("set session_replication_role = origin");
  await db.query("update public.interventions set status='completed', completed_at=now() where id=$1", [job]);

  const warranty = await one("insert into public.warranty_cases(intervention_id,client_id,description) values($1,$2,'Le disjoncteur saute encore.') returning id,updated_at", [job, client.id]);
  await asUser(db, admin, "select to_jsonb(public.resolve_warranty($1,'reviewing','Dossier en cours d’examen.',$2)) v", [warranty.id, warranty.updated_at]);
  // 2026-12-26 (20261226110004): the administration and the artisan are told of the request, the
  // artisan of the answer too; the client still receives exactly one message, the answer.
  const every = (await db.query("select recipient_id,title,body,intervention_id from public.notifications where kind='warranty_updated'")).rows;
  assert.equal(every.length, 4);
  const told = every.filter(n => n.recipient_id === client.id);
  assert.equal(told.length, 1);
  assert.deepEqual([told[0].recipient_id, told[0].intervention_id], [client.id, job]);
  assert.match(told[0].body, /en cours d’examen/);
  assert.doesNotMatch(told[0].body, /disjoncteur/);
  console.log("PASS: pending amendment blocks completion, warranty answer notifies the client once, search ignores accents");
} finally { await db.close(); }
