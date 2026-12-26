// End-to-end SQL path from assignment through cash declaration and debit. Synthetic Stripe
// identifiers only: the trusted service links its intent and reports the verified state.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase } from "./phase2-lot-a-http-harness.mjs";

const db = await freshDatabase();
const [client, artisan, admin] = Array.from({ length: 3 }, () => ({ id: randomUUID() }));
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const service = (sql, args) => db.transaction(async tx => {
  await tx.exec("set local role service_role");
  return (await tx.query(sql, args)).rows[0]?.v;
});
const denied = (operation, code, pattern) => assert.rejects(operation, error => {
  assert.equal(error.code, code, error.message);
  if (pattern) assert.match(error.message, pattern);
  return true;
});
const mode = live => db.query("select public.set_stripe_mode($1,true)", [live]);
const assign = job => db.query("update public.interventions set artisan_id=$1,status='assigned' where id=$2", [artisan.id, job]);
const request = async () => (await one("insert into public.interventions(client_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,status) values($1,'panel','Tableau électrique','1 rue Exemple','97215','Rivière-Salée','scheduled',1000,2000,'requested') returning id", [client.id])).id;
const declare = job => asUser(db, artisan, "select public.declare_onsite_receipt($1) v", [job]);
const reserve = (id, live = false, retry = false) => service("select to_jsonb(public.reserve_artisan_debit($1,$2,$3)) v", [id, live, retry]);
const bind = (id, intent) => service("update public.artisan_debit_attempts set intent_id=$2 where id=$1 and intent_id is null returning id v", [id, intent]);
const record = (id, intent, state) => service("select public.record_artisan_debit($1,$2,$3) v", [id, intent, state]);
const due = job => one("select * from public.artisan_dues where intervention_id=$1", [job]);

try {
  for (const user of [client, artisan, admin]) await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())", [user.id, user.id + "@example.test", { full_name: "Compte Essai", role: user === artisan ? "artisan" : "client" }]);
  await db.query("update public.profiles set role='admin' where id=$1", [admin.id]);
  await db.query("update public.profiles set artisan_approved=true where id=$1", [artisan.id]);
  await db.query("insert into public.artisan_profiles(user_id,application_status) values($1,'approved') on conflict(user_id) do update set application_status='approved'", [artisan.id]);
  await mode(false);
  for (const user of [client, artisan, admin]) {
    for (const table of ["artisan_mandates", "artisan_debit_attempts", "artisan_dues"])
      await denied(asUser(db, user, "select count(*) v from public." + table), "42501");
    await denied(asUser(db, user, "select public.reserve_artisan_debit($1,false,false) v", [randomUUID()]), "42501");
    await denied(asUser(db, user, "select public.record_artisan_debit($1,'pi_QA','paid') v", [randomUUID()]), "42501");
  }
  for (const signature of ["public.fail_unbound_artisan_debit(uuid)", "public.reserve_artisan_debit(uuid,boolean,boolean)", "public.record_artisan_debit(uuid,text,text)"]) {
    assert.equal((await one("select has_function_privilege('anon',$1,'EXECUTE') allowed", [signature])).allowed, false);
  }
  const job = await request(), next = await request();
  await denied(db.query(`insert into public.interventions(client_id,artisan_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,status)
    select client_id,$2,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,'assigned' from public.interventions where id=$1`,
    [job, artisan.id]), "P0001", /mandate/);
  await denied(assign(job), "P0001", /mandate/);
  const mandate = await service("insert into public.artisan_mandates(artisan_id,live,session_id) values($1,false,'cs_test_mandate') returning id v", [artisan.id]);
  await denied(assign(job), "P0001", /mandate/);
  await service("update public.artisan_mandates set customer_id='cus_QA',method_id='pm_QA',mandate_id='mandate_QA',sepa_fee_cents=25,accepted_at=now() where id=$1", [mandate]);
  await mode(true);
  await denied(assign(job), "P0001", /mandate/);
  await mode(false);
  await assign(job);
  await db.query("update public.interventions set status='completed' where id=$1", [job]);
  await db.query(`insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_cents,total_cents,tax_rate,status,accepted_at)
    values($1,$2,'[{"label":"Essai","quantity":1,"unit_price_cents":10010}]',10010,0,10010,0,'accepted',now())`, [job, artisan.id]);
  await mode(true);
  await denied(declare(job), "P0001", /mandate/);
  assert.equal((await one("select status from public.interventions where id=$1", [job])).status, "completed");
  assert.equal(await due(job), undefined);
  await mode(false);
  await declare(job);
  const debt = await due(job);
  assert.deepEqual([debt.live, debt.amount_cents, debt.sepa_fee_cents, debt.status], [false, 1502, 25, "pending_confirmation"]);
  await denied(reserve(debt.id), "P0001", /not payable/);
  await asUser(db, client, "select public.respond_cash_commission($1,true) v", [job]);
  await denied(reserve(debt.id, true), "P0001", /context/);
  await mode(true);
  await denied(reserve(debt.id), "P0001", /context/);
  await mode(false);
  console.log("PASS: private commands and tables, active mandate and matching mode required, no collection before confirmation");

  const rejected = await reserve(debt.id);
  const rejectCreation = id => service("select public.fail_unbound_artisan_debit($1) v", [id]);
  await rejectCreation(rejected.id);
  await denied(reserve(debt.id), "P0001", /not payable/);
  const first = await reserve(debt.id,false,true);
  assert.deepEqual([first.amount_cents, first.sepa_fee_cents, first.live, first.authorization_id], [1527, 25, false, mandate]);
  assert.equal((await reserve(debt.id)).id, first.id);
  assert.equal((await one("select count(*)::int n from public.artisan_debit_attempts where status='processing'")).n, 1);
  await denied(record(first.id, "pi_One", "paid"), "22023");
  await bind(first.id, "pi_One");
  await rejectCreation(first.id);
  assert.equal((await reserve(debt.id)).id, first.id);
  await denied(record(first.id, "pi_Other", "paid"), "22023");
  await record(first.id, "pi_One", "failed");
  await record(first.id, "pi_One", "failed");
  assert.equal((await due(job)).status, "failed");
  await denied(assign(next), "P0001", /Unpaid/);
  await denied(reserve(debt.id), "P0001", /not payable/);
  // A higher current mandate price cannot raise the fee already agreed on this debt.
  await service("update public.artisan_mandates set sepa_fee_cents=50 where id=$1", [mandate]);
  const second = await reserve(debt.id, false, true);
  assert.deepEqual([second.amount_cents, second.sepa_fee_cents], [1527, 25]);
  assert.equal(second.amount_cents, (await due(job)).amount_cents + second.sepa_fee_cents);
  assert.notEqual(second.id, first.id);
  assert.equal((await reserve(debt.id, false, true)).id, second.id);
  await record(first.id, "pi_One", "paid");
  assert.equal((await due(job)).status, "processing");
  await denied(bind(second.id, "pi_One"), "23505");
  await bind(second.id, "pi_Two");
  await record(second.id, "pi_Two", "paid");
  const paid = await due(job);
  assert.deepEqual([paid.status, paid.amount_cents, paid.sepa_fee_cents], ["paid", 1502, 25]);
  assert.ok(paid.paid_at);
  await record(second.id, "pi_Two", "paid");
  await record(second.id, "pi_Two", "failed");
  assert.deepEqual(await due(job), paid);
  await denied(reserve(debt.id, false, true), "P0001", /not payable/);
  await assign(next);
  await service("update public.artisan_mandates set inactive_at=now() where id=$1", [mandate]);
  await denied(assign(await request()), "P0001", /mandate/);
  console.log("PASS: single reservation, exact provider reference, failure blocks work, explicit retry, stale and duplicate results ignored");

  await record(second.id, "pi_Two", "disputed");
  const disputed = await due(job);
  assert.deepEqual([disputed.status, disputed.paid_at], ["disputed", null]);
  await denied(reserve(debt.id, false, true), "P0001", /not payable/);
  await denied(asUser(db, admin, "select public.resolve_cash_commission($1,true,'Décision') v", [job]), "P0001");
  await denied(asUser(db, client, "select public.respond_cash_commission($1,true) v", [job]), "P0001");
  await record(second.id, "pi_Two", "paid");
  assert.deepEqual(await due(job), disputed);
  console.log("PASS: disputed debit cannot be reopened as a cash declaration dispute or collected again");
} finally { await db.close(); }
