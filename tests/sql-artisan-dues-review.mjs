// SQL boundary of cash commissions with all reconciliation and mandate guards active.
import { testMandates } from "./artisan-mandate-fixture.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase } from "./phase2-lot-a-http-harness.mjs";

const db = await freshDatabase();
const [client, artisan, other, admin] = Array.from({ length: 4 }, () => ({ id: randomUUID() }));
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const denied = (operation, code) => assert.rejects(operation, error => { assert.equal(error.code, code, error.message); return true; });
const declare = (user, job) => asUser(db, user, "select public.declare_onsite_receipt($1) v", [job]);
const context = (user, job) => asUser(db, user, "select public.onsite_receipt_context($1) v", [job]);
const respond = (user, job, confirm) => asUser(db, user, "select public.respond_cash_commission($1,$2) v", [job, confirm]);
const resolve = (user, job, confirm, reason = "Reçu vérifié") => asUser(db, user, "select public.resolve_cash_commission($1,$2,$3) v", [job, confirm, reason]);
const due = job => one("select * from public.artisan_dues where intervention_id=$1", [job]);

async function fixture(method = null) {
  const job = (await one("insert into public.interventions(client_id,artisan_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,status) values($1,$2,'panel','Tableau électrique','1 rue Exemple','97215','Rivière-Salée','scheduled',1000,2000,'completed') returning id", [client.id, artisan.id])).id;
  const quote = (await one(`insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_cents,total_cents,tax_rate,status,accepted_at)
    values($1,$2,'[{"label":"Essai","quantity":1,"unit_price_cents":10010}]',10010,0,10010,0,'accepted',now()) returning id`, [job, artisan.id])).id;
  for (const [version, status] of [[1, "accepted"], [2, "rejected"]])
    await db.query(`insert into public.quote_amendments(intervention_id,base_quote_id,artisan_id,version,reason,lines,subtotal_cents,tax_rate,tax_cents,total_cents,status)
      values($1,$2,$3,$4,'Essai','[{"label":"Essai","quantity":1,"unit_price_cents":2000}]',2000,0,0,2000,$5)`, [job, quote, artisan.id, version, status]);
  if (method) await db.query("insert into public.phone_booking_requests(actor_id,request_id,payload,contact,method,indicative_price_version,expected_min_cents,expected_max_cents,phone_verified,status,intervention_id) values($1,$2,'{}','{}',$3,1,1000,15000,true,'confirmed',$4)", [client.id, randomUUID(), method, job]);
  return { job, quote };
}

try {
  for (const user of [client, artisan, admin, other]) await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())", [user.id, user.id + "@example.test", { full_name: "Compte Essai", role: user === artisan ? "artisan" : "client" }]);
  await db.query("update public.profiles set role='admin' where id=$1", [admin.id]);
  await db.query("update public.profiles set artisan_approved=true, stripe_account_id='acct_Test' where id=$1", [artisan.id]);
  await db.query("insert into public.artisan_profiles(user_id,application_status) values($1,'approved') on conflict(user_id) do update set application_status='approved'", [artisan.id]);
  await testMandates(db, [artisan.id]);
  const { job, quote } = await fixture();
  for (const user of [artisan, admin, client, other]) await denied(asUser(db, user, "select count(*) v from public.artisan_dues"), "42501");
  await denied(declare(client, job), "42501");
  await denied(context(other, job), "P0002");
  assert.equal((await context(artisan, job)).can_declare, true);
  assert.equal((await context(client, job)).can_declare, false);
  await denied(db.query("insert into public.payments(quote_id,session_id,total_cents,status,paid_at,method) values($1,$2,12010,'paid',now(),'on_site_declared')", [quote, "onsite:" + job]), "42501");
  // A downstream refusal (e.g. mandate check) rolls back receipt, payment and attempt together.
  await db.exec(`create function public.qa_abort_cash() returns trigger language plpgsql as $$
    begin raise exception 'Fixture refusal' using errcode='55000'; end; $$;
    create trigger qa_abort_cash before insert on public.artisan_dues for each row execute function public.qa_abort_cash();`);
  await denied(declare(artisan, job), "55000");
  for (const table of ["on_site_receipts", "payments", "payment_attempts", "artisan_dues"])
    assert.equal((await one(`select count(*)::int n from public.${table}`)).n, 0, table);
  assert.equal((await one("select status from public.interventions where id=$1", [job])).status, "completed");
  await db.exec("drop trigger qa_abort_cash on public.artisan_dues; drop function public.qa_abort_cash()");
  const receipt = await declare(artisan, job);
  assert.deepEqual(receipt, { method: "on_site_declared", status: "declared_received", currency: "eur", amount_cents: 12010, available: false, can_declare: false, cash_status: "pending_confirmation" });
  assert.deepEqual(await declare(artisan, job), receipt);
  assert.deepEqual(await context(client, job), receipt);
  const row = await due(job);
  assert.deepEqual([row.artisan_id, row.amount_cents, row.kind, row.status, row.paid_at], [artisan.id, 1802, "cash_commission", "pending_confirmation", null]);
  assert.equal((await one("select status from public.interventions where id=$1", [job])).status, "paid");
  assert.equal((await one("select method from public.payment_attempts where quote_id=$1", [quote])).method, "on_site_declared");
  await denied(asUser(db, client, "select public.begin_platform_checkout($1) v", [quote]), "P0001");
  await denied(db.query("insert into public.payments(quote_id,session_id,total_cents,status,paid_at) values($1,'cs_test_duplicate',12010,'paid',now())", [quote]), "23505");
  await denied(asUser(db, artisan, "update public.artisan_dues set status='cancelled' where id=$1", [row.id]), "42501");
  await denied(db.query("update public.payment_attempts set method='stripe' where quote_id=$1", [quote]), "P0001");
  await denied(db.query("update public.payments set total_cents=3 where id=$1", [row.payment_id]), "P0001");
  await denied(db.query("insert into public.artisan_dues(artisan_id,intervention_id,payment_id,kind,amount_cents,status) values($1,$2,$3,'cash_commission',1802,'due')", [artisan.id, job, row.payment_id]), "23505");
  console.log("PASS: one private commission per cash payment, accepted changes only, half-cent rounded once, no later Checkout");
  await denied(respond(other, job, true), "P0002");
  await denied(respond(artisan, job, true), "P0002");
  await denied(respond(client, job, null), "22023");
  assert.deepEqual(await respond(client, job, true), { intervention_id: job, status: "due" });
  assert.equal((await respond(client, job, true)).status, "due");
  await denied(respond(client, job, false), "P0001");
  assert.equal((await context(artisan, job)).cash_status, "due");
  const deferred = (await fixture("on_site")).job;
  await declare(artisan, deferred);
  assert.equal((await context(client, deferred)).cash_status, "pending_confirmation");
  assert.equal((await respond(client, deferred, false)).status, "disputed");
  await denied(resolve(client, deferred, true), "42501");
  await denied(resolve({ ...admin, aal: "aal1" }, deferred, true), "PT403");
  await denied(resolve(admin, deferred, true, "  "), "22023");
  assert.equal((await resolve(admin, deferred, false)).status, "cancelled");
  await denied(resolve(admin, deferred, true), "P0001");
  const silent = (await fixture()).job;
  await declare(artisan, silent);
  assert.equal((await resolve(admin, silent, true)).status, "due");
  assert.equal((await one("select count(*)::int n from public.platform_audit where action='cash_commission_resolved'")).n, 2);
  console.log("PASS: owner-only response, no implicit collection, MFA and audited resolution of dispute or silence");
  const hold = await fixture("card_hold");
  await denied(declare(artisan, hold.job), "P0001");
  const checkout = await fixture();
  await asUser(db, client, "select public.begin_platform_checkout($1) v", [checkout.quote]);
  await denied(declare(artisan, checkout.job), "P0001");
  const card = await fixture();
  await db.query("insert into public.payments(quote_id,session_id,total_cents,status,paid_at) values($1,'cs_test_dues',12010,'paid',now())", [card.quote]);
  await denied(declare(artisan, card.job), "P0001");
  await db.query("insert into public.platform_settings(key,value,version,updated_by) values('commission_bps','{\"bps\":1500}',1,$1)", [admin.id]);
  await asUser(db, admin, "select public.platform_reconcile(100) v");
  assert.equal((await one("select count(*)::int n from public.artisan_dues")).n, 3);
  assert.equal((await one("select count(*)::int n from public.platform_ledger_entries l join public.payments p on p.id=l.payment_id where p.method='on_site_declared'")).n, 0);
  await denied(db.query("select public.platform_record_commission_withheld($1,'evt_cash','application_fee.created',$2,'fee_cash','succeeded',1802,'eur')", [row.payment_id, "onsite:" + job]), "P0001");
  const report = await asUser(db, admin, "select public.platform_finance_report() v");
  assert.deepEqual([report.ledger.missing_settlement, report.ledger.settled_count, report.ledger.commission_estimated_count], [0, 1, 0]);
  console.log("PASS: hold, open Checkout or card payment exclude cash; no false bank settlement or duplicate estimate");
} finally { await db.close(); }
