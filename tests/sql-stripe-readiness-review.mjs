// Stripe readiness (finishing lot of 2026-12-26): real migrations on an isolated PGlite. Provider
// references are injected as the trusted server would pass them after re-reading Stripe.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase } from "./phase2-lot-a-http-harness.mjs";

const db = await freshDatabase();
const [client, artisan, admin, other] = [1, 2, 3, 4].map(() => ({ id: randomUUID() }));
const rows = async (query, args = []) => (await db.query(query, args)).rows;
const one = async (query, args = []) => (await rows(query, args))[0];
const service = async (query, args = []) => db.transaction(async tx => { await tx.exec("set local role service_role"); return (await tx.query(query, args)).rows[0]?.v; });
const denied = (promise, code) => assert.rejects(promise, error => error.code === code, `expected ${code}`);
let checks = 0;
const eq = (a, b, m) => { assert.deepEqual(a, b, m); checks++; };
try {
  for (const [user, role] of [[client, "client"], [artisan, "artisan"], [admin, "client"], [other, "client"]])
    await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())",
      [user.id, `${user.id}@example.test`, JSON.stringify({ full_name: "Essai", role })]);
  await db.query("update public.profiles set role='admin' where id=$1", [admin.id]);
  await db.query("update public.profiles set artisan_approved=true where id=$1", [artisan.id]);
  await db.query("insert into public.artisan_profiles(user_id,application_status) values($1,'approved') on conflict(user_id) do update set application_status='approved'", [artisan.id]);
  async function completedJob() {
    const job = (await one("insert into public.interventions(client_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents) values($1,'panel','Le tableau saute souvent.','1 rue Victor Hugo','97215','Rivière-Salée','scheduled',1000,2000) returning id", [client.id])).id;
    await db.exec("set session_replication_role = replica");
    await db.query("update public.interventions set status='completed', completed_at=now(), artisan_id=$2 where id=$1", [job, artisan.id]);
    const quote = (await one("insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_cents,total_cents,tax_rate,status) values($1,$2,'[{\"label\":\"Essai\",\"quantity\":1,\"unit_price_cents\":10000}]',10000,850,10850,8.5,'accepted') returning id", [job, artisan.id])).id;
    await db.exec("set session_replication_role = origin");
    return { job, quote };
  }
  const begin = quote => asUser(db, client, "select public.begin_platform_checkout_with_saved_customer($1,false) v", [quote]);
  const reconcile = (id, session, state) => service("select public.reconcile_platform_checkout($1,$2,$3,$4)", [id, client.id, session, state]);
  const status = async id => (await one("select status from public.platform_checkouts where id=$1", [id])).status;
  const age = (id, interval) => db.query(`update public.platform_checkouts set created_at=clock_timestamp()-interval '${interval}' where id=$1`, [id]).catch(async () => {
    // created_at is part of the immutable snapshot: the test ages the row with triggers off.
    await db.exec("set session_replication_role = replica");
    await db.query(`update public.platform_checkouts set created_at=clock_timestamp()-interval '${interval}' where id=$1`, [id]);
    await db.exec("set session_replication_role = origin");
  });

  // ---- paiement.1 : a ledger without session is released after 24 h 30, never earlier ----
  const a = await completedJob();
  // No payout account yet: refused BEFORE any ledger exists, and the artisan is told once.
  await denied(begin(a.quote), "P0001");
  eq((await one("select count(*)::int n from public.platform_checkouts")).n, 0);
  eq(await service("select public.notify_recipient_account_required($1) v", [a.quote]), true);
  eq(await service("select public.notify_recipient_account_required($1) v", [a.quote]), false);
  const notice = await rows("select recipient_id,kind,intervention_id,body from public.notifications where dedupe_key like 'payout_account_required:%'");
  eq(notice.length, 1); eq([notice[0].recipient_id, notice[0].kind, notice[0].intervention_id], [artisan.id, "payment_reminder", a.job]);
  assert.match(notice[0].body, /compte de versement/);
  await denied(asUser(db, client, "select public.notify_recipient_account_required($1) v", [a.quote]), "42501");

  await db.query("update public.profiles set stripe_account_id='acct_QAReady' where id=$1", [artisan.id]);
  const first = await begin(a.quote);
  eq(await status(first), "preparing");
  await denied(reconcile(first, null, "expired"), "42501"); // too young
  await age(first, "24 hours");
  await denied(reconcile(first, null, "expired"), "42501"); // a lost provider session may still be open
  await age(first, "24 hours 31 minutes");
  await denied(reconcile(first, "cs_test_never_bound", "expired"), "42501");
  await denied(reconcile(first, null, "awaiting_bank"), "42501");
  await reconcile(first, null, "expired");
  eq(await status(first), "expired");
  // The dossier is free again: a new attempt creates a new ledger, and the artisan account can change.
  const second = await begin(a.quote);
  assert.notEqual(second, first); checks++;
  // Row left in needs_review by the previous code: same release, same delay.
  await reconcile(second, null, "needs_review");
  eq(await status(second), "needs_review");
  await denied(reconcile(second, null, "expired"), "42501");
  await age(second, "25 hours");
  await reconcile(second, null, "expired");
  eq(await status(second), "expired");
  // A ledger WITH a session is never released by age alone.
  const third = await begin(a.quote);
  await service("select public.qualify_platform_checkout($1,$2,'acct_QAReady',1000,'https://example.test')", [third, client.id]);
  await service("select public.bind_platform_checkout($1,$2,'cs_test_QABound',10850,'eur',clock_timestamp()+interval '23 hours')", [third, client.id]);
  await age(third, "30 hours");
  await denied(reconcile(third, null, "expired"), "42501");
  eq(await status(third), "open");
  await reconcile(third, "cs_test_QABound", "expired");
  eq(await status(third), "expired");

  // ---- paiement.5 : a card-hold payment has its own refusal reason, read before any click ----
  const operator = { id: admin.id };
  for (const scope of ["finance_read", "finance_write"]) await db.query("insert into public.platform_operator_grants(user_id,scope,granted_by) values($1,$2,$1)", [admin.id, scope]);
  const h = await completedJob();
  await db.exec("set session_replication_role = replica");
  const pay = (await one("insert into public.payments(quote_id,session_id,total_cents,currency,status,method,paid_at) values($1,'cs_test_QAHold',10850,'eur','paid','stripe',now()) returning id", [h.quote])).id;
  const request = (await one("insert into public.platform_refund_requests(request_id,payment_id,amount_cents,currency,reason,content_fingerprint,status,requested_by) values(gen_random_uuid(),$1,1000,'eur','Geste commercial QA',repeat('a',32),'approved',$2) returning id", [pay, admin.id])).id;
  await db.exec("set session_replication_role = origin");
  eq((await asUser(db, operator, "select public.read_refund_execution($1) v", [request])).reason, "legacy_binding_missing");
  await db.exec("set session_replication_role = replica");
  await db.query("insert into public.guest_settlements(intervention_id,actor_id,quote_id,artisan_id,request_id,session_id,intent_id,authorized_max,amount_cents,amendments,status) values($1,$2,$3,$4,gen_random_uuid(),'cs_test_QAHold','pi_QAHold',20000,10850,'[]','paid')", [h.job, client.id, h.quote, artisan.id]);
  await db.exec("set session_replication_role = origin");
  const read = await asUser(db, operator, "select public.read_refund_execution($1) v", [request]);
  eq([read.reason, read.eligible], ["card_hold_settlement", false]);
  await denied(asUser(db, client, "select public.read_refund_execution($1) v", [request]), "42501");

  console.log(`PASS: stripe readiness SQL review (${checks} checks)`);
} finally { await db.close(); }
