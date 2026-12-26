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
  // The per-minute rate limit is not the subject here: each attempt starts from a clean window.
  const begin = async (quote, live = false) => { await db.exec("delete from public.action_limits"); return asUser(db, client, "select public.begin_platform_checkout_with_saved_customer($1,$2) v", [quote, live]); };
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
  // A suspended artisan is refused for another reason: the payout account is not blamed.
  await db.query("update public.profiles set artisan_approved=false where id=$1", [artisan.id]);
  eq(await service("select public.notify_recipient_account_required($1) v", [a.quote]), false);
  await db.query("update public.profiles set artisan_approved=true where id=$1", [artisan.id]);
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

  // ---- paiement.8 : Finance sees waiting Checkouts and authorizes one recheck (scope + second factor + audit) ----
  const w = await completedJob();
  const waitingId = await begin(w.quote);
  await service("select public.qualify_platform_checkout($1,$2,'acct_QAReady',1000,'https://example.test')", [waitingId, client.id]);
  eq(await asUser(db, operator, "select public.finance_waiting_checkouts() v"), []);
  await denied(asUser(db, operator, "select public.authorize_checkout_recheck($1) v", [waitingId]), "P0001"); // no session yet
  await service("select public.bind_platform_checkout($1,$2,'cs_test_QAWaiting',10850,'eur',clock_timestamp()+interval '23 hours')", [waitingId, client.id]);
  eq(await asUser(db, operator, "select public.finance_waiting_checkouts() v"), []); // younger than 30 minutes
  await age(waitingId, "45 minutes");
  const listed = await asUser(db, operator, "select public.finance_waiting_checkouts() v");
  eq(listed.map(c => [c.id, c.status, c.amount_cents]), [[waitingId, "open", 10850]]);
  assert.equal("session_id" in listed[0], false); checks++;
  await denied(asUser(db, client, "select public.finance_waiting_checkouts() v"), "42501");
  await denied(asUser(db, client, "select public.authorize_checkout_recheck($1) v", [waitingId]), "42501");
  await denied(asUser(db, { id: admin.id, aal: "aal1" }, "select public.authorize_checkout_recheck($1) v", [waitingId]), "PT403");
  const granted = await asUser(db, operator, "select public.authorize_checkout_recheck($1) v", [waitingId]);
  eq([granted.id, granted.session_id, granted.actor_id, granted.status], [waitingId, "cs_test_QAWaiting", client.id, "open"]);
  eq((await rows("select actor_id,target_id from public.platform_audit where action='checkout_recheck_requested'")), [{ actor_id: admin.id, target_id: waitingId }]);
  await reconcile(waitingId, "cs_test_QAWaiting", "expired");
  await denied(asUser(db, operator, "select public.authorize_checkout_recheck($1) v", [waitingId]), "P0001");

  // ---- paiement.3 : the server confirms an authorized hold booking without the customer's session ----
  const version = (await one("select version from indicative_price_private.versions order by version desc limit 1"))?.version;
  assert.ok(version, "a published indicative price version exists"); checks++;
  const category = (await one("select k from indicative_price_private.versions v, jsonb_object_keys(v.ranges) k where v.version=$1 limit 1", [version])).k;
  const booking = async () => {
    const key = randomUUID();
    await db.query("insert into public.phone_booking_requests(actor_id,request_id,payload,contact,method,expected_max_cents,phone_verified,expected_min_cents,indicative_price_version) values($1,$2,$3,$4,'card_hold',18000,false,9000,$5)",
      [other.id, key, JSON.stringify({ category, description: "Les prises du salon ne fonctionnent plus.", address: "1 rue Victor Hugo", postal_code: "97215", city: "Rivière-Salée", urgency: "scheduled" }),
       JSON.stringify({ first_name: "Essai", last_name: "Client", email: "essai@example.test", phone: "+596696000001" }), version]);
    await service("select public.record_phone_booking_provider($1,$2,$3,$4,'session')", [other.id, key, "cs_test_QAHold" + key.slice(0, 8), "pi_QAHold" + key.slice(0, 8)]);
    return { key, authorize: () => service("select public.record_phone_booking_provider($1,$2,$3,$4,'authorize',18000,'eur','requires_capture')", [other.id, key, "cs_test_QAHold" + key.slice(0, 8), "pi_QAHold" + key.slice(0, 8)]) };
  };
  const confirmHold = key => service("select public.confirm_authorized_phone_booking($1,$2) v", [other.id, key]);
  const jobsOf = async () => Number((await one("select count(*) n from public.interventions where client_id=$1", [other.id])).n);
  const hb = await booking();
  await denied(confirmHold(hb.key), "42501"); // no authorization read at the provider yet
  eq(await jobsOf(), 0);
  await hb.authorize();
  await denied(asUser(db, other, "select public.confirm_authorized_phone_booking($1,$2) v", [other.id, hb.key]), "42501"); // service only
  eq(await confirmHold(hb.key), "confirmed");
  const made = await one("select b.status,i.client_id,i.status job from public.phone_booking_requests b join public.interventions i on i.id=b.intervention_id where b.request_id=$1", [hb.key]);
  eq(made, { status: "confirmed", client_id: other.id, job: "requested" });
  eq(await confirmHold(hb.key), "confirmed"); // replay, or browser return first: one dossier only
  eq(await jobsOf(), 1);
  eq((await one("select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),'none') v")).v, "none"); // no identity left behind
  eq(await service("select public.begin_phone_booking_release($1,$2) v", [other.id, hb.key]), "confirmed"); // never frees a created dossier
  // A booking that can no longer be created is blocked before the server frees the authorization.
  await db.exec("delete from public.action_limits");
  const rb = await booking();
  await rb.authorize();
  await denied(asUser(db, other, "select public.begin_phone_booking_release($1,$2) v", [other.id, rb.key]), "42501");
  eq(await service("select public.begin_phone_booking_release($1,$2) v", [other.id, rb.key]), "cancelling");
  eq(await confirmHold(rb.key), "cancelled");
  // The customer is told once, and the booking stays blocked until the provider is read as cancelled.
  eq(await service("select public.begin_phone_booking_release($1,$2) v", [other.id, rb.key]), "cancelling");
  const told = await rows("select kind,body from public.notifications where recipient_id=$1 and dedupe_key like 'booking_not_created:%'", [other.id]);
  eq(told.length, 1); assert.match(told[0].body, /rien ne sera débité/); checks++;
  const complete = key => service("select public.complete_phone_booking_release($1,$2) v", [other.id, key]);
  await denied(complete(rb.key), "42501");
  await denied(complete(hb.key), "42501"); // a created dossier is never closed
  await service("select public.record_phone_booking_provider($1,$2,$3,$4,'release',null,null,'canceled')", [other.id, rb.key, "cs_test_QAHold" + rb.key.slice(0, 8), "pi_QAHold" + rb.key.slice(0, 8)]);
  await denied(asUser(db, other, "select public.complete_phone_booking_release($1,$2) v", [other.id, rb.key]), "42501");
  eq(await complete(rb.key), "cancelled"); eq(await complete(rb.key), "cancelled");
  eq(await jobsOf(), 1);

  // ---- paiement.9 / paiement.o1 : the mode is recorded by the script only; test -> real releases test references ----
  const state = () => service("select public.stripe_operations_state() v");
  for (const who of [client, admin]) await denied(asUser(db, who, "select public.set_stripe_mode(false)"), "42501");
  await denied(service("select public.set_stripe_mode(false) v"), "42501");
  await denied(asUser(db, admin, "select public.stripe_operations_state() v"), "42501");
  eq((await state()).live_mode, null);
  const sqlMode = async (live, reset = false) => (await one("select public.set_stripe_mode($1,$2) v", [live, reset])).v;
  // First recording: nothing is cleared, even with an existing account.
  const firstMode = await sqlMode(false);
  eq([firstMode.changed, firstMode.payout_accounts_cleared, firstMode.checkouts_released], [true, 0, 0]);
  eq((await sqlMode(false)).changed, false);
  eq((await one("select stripe_account_id from public.profiles where id=$1", [artisan.id])).stripe_account_id, "acct_QAReady");
  // A test Checkout is open, a test payout account exists and a test hold was left unfinished when the real key arrives.
  const lostHold = await booking();
  const bookingStatus = async key => (await one("select status from public.phone_booking_requests where request_id=$1", [key])).status;
  const m = await completedJob();
  const open = await begin(m.quote);
  await service("select public.qualify_platform_checkout($1,$2,'acct_QAReady',1000,'https://example.test')", [open, client.id]);
  await service("select public.bind_platform_checkout($1,$2,'cs_test_QAMode',10850,'eur',clock_timestamp()+interval '23 hours')", [open, client.id]);
  eq((await one("select status from public.payments where session_id='cs_test_QAMode'")).status, "pending");
  eq((await state()).waiting_checkouts, 0);
  await age(open, "31 minutes");
  eq((await state()).waiting_checkouts, 1);
  const asked = await sqlMode(true);
  eq([asked.changed, asked.needs_reset, asked.payout_accounts_cleared, asked.checkouts_released], [false, true, 1, 1]);
  eq((await state()).live_mode, false);
  eq(await status(open), "open"); assert.notEqual(await bookingStatus(lostHold.key), "cancelled"); checks++;
  const switched = await sqlMode(true, true);
  eq([switched.changed, switched.live_mode, switched.payout_accounts_cleared, switched.checkouts_released], [true, true, 1, 1]);
  eq(await status(open), "expired");
  eq([await bookingStatus(lostHold.key), await bookingStatus(hb.key)], ["cancelled", "confirmed"]); // the customer may book again; the dossier is kept
  eq((await one("select details from public.platform_audit where action='stripe_mode_changed' order by id desc limit 1")).details.test_holds_closed, 1);
  eq((await one("select status,failure_code from public.payments where session_id='cs_test_QAMode'")), { status: "failed", failure_code: "expired" });
  eq((await one("select stripe_account_id from public.profiles where id=$1", [artisan.id])).stripe_account_id, null);
  const after = await state();
  eq([after.live_mode, after.payout_accounts, after.unpaid_checkouts, after.waiting_checkouts, after.last_event_at], [true, 0, 0, 0, null]);
  eq((await rows("select details from public.platform_audit where action='stripe_mode_changed' order by id")).map(r => r.details.live), [false, true]);
  // The artisan opens a real account, the payer starts again: a new ledger, in the recorded mode only.
  await db.query("update public.profiles set stripe_account_id='acct_QALive' where id=$1", [artisan.id]);
  await denied(begin(m.quote), "42501"); // server still on the test key: refused, nothing created
  const liveCheckout = await begin(m.quote, true);
  assert.notEqual(liveCheckout, open); checks++;
  // The paid history of the other mode is never rewritten.
  eq(await status(third), "expired");

  // ---- paiement.4 : finished card-hold dossier — customer notices, Finance list, Finance capture gate ----
  const holdJob = (await one("select intervention_id id from public.phone_booking_requests where request_id=$1", [hb.key])).id;
  const notices = async () => (await rows("select dedupe_key k from public.notifications where recipient_id=$1 and kind='payment_reminder' order by created_at,dedupe_key", [other.id])).map(n => n.k.split(":")[0]);
  eq(await service("select public.emit_hold_settlement_reminders(100) v"), 0); // not finished: nothing
  await db.query("insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_cents,total_cents,tax_rate,status) values($1,$2,'[{\"label\":\"Essai\",\"quantity\":1,\"unit_price_cents\":10000}]',10000,850,10850,8.5,'accepted')", [holdJob, artisan.id]).catch(async () => {
    await db.exec("set session_replication_role = replica");
    await db.query("insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_cents,total_cents,tax_rate,status) values($1,$2,'[{\"label\":\"Essai\",\"quantity\":1,\"unit_price_cents\":10000}]',10000,850,10850,8.5,'accepted')", [holdJob, artisan.id]);
    await db.exec("set session_replication_role = origin");
  });
  await db.exec("set session_replication_role = replica");
  await db.query("update public.interventions set status='in_progress', artisan_id=$2 where id=$1", [holdJob, artisan.id]);
  await db.exec("set session_replication_role = origin");
  await db.exec("alter table public.interventions disable trigger user");
  await db.exec("alter table public.interventions enable trigger hold_settlement_due_notice");
  await db.query("update public.interventions set status='completed', completed_at=now() where id=$1", [holdJob]);
  await db.exec("alter table public.interventions enable trigger user");
  eq(await notices(), ["hold_settlement_due"]); // sent at the end of the intervention, by the trigger
  eq(await service("select public.emit_hold_settlement_reminders(100) v"), 0); // same day: no second notice
  await db.exec("alter table public.interventions disable trigger user");
  await db.query("update public.interventions set completed_at=now()-interval '25 hours' where id=$1", [holdJob]);
  await db.exec("alter table public.interventions enable trigger user");
  eq(await service("select public.emit_hold_settlement_reminders(100) v"), 1); // the day after: one reminder
  eq(await service("select public.emit_hold_settlement_reminders(100) v"), 0);
  eq(await notices(), ["hold_settlement_due", "hold_settlement_reminder"]);
  await denied(asUser(db, other, "select public.emit_hold_settlement_reminders(100) v"), "42501");
  assert.doesNotMatch((await rows("select body from public.notifications where recipient_id=$1 and kind='payment_reminder'", [other.id])).map(n => n.body).join(" "), /depuis hier|Tant que vous/); checks++;
  const pendingHolds = await asUser(db, operator, "select public.finance_pending_hold_settlements() v");
  eq(pendingHolds.map(x => [x.intervention_id, x.settlement_status]), [[holdJob, null]]);
  await denied(asUser(db, other, "select public.finance_pending_hold_settlements() v"), "42501");
  await denied(asUser(db, other, "select public.authorize_finance_hold_capture($1) v", [holdJob]), "42501");
  await denied(asUser(db, { id: admin.id, aal: "aal1" }, "select public.authorize_finance_hold_capture($1) v", [holdJob]), "PT403");
  await denied(asUser(db, operator, "select public.authorize_finance_hold_capture($1) v", [w.job]), "P0001"); // not a card-hold dossier
  eq(await asUser(db, operator, "select public.authorize_finance_hold_capture($1) v", [holdJob]), other.id);
  eq((await rows("select actor_id,target_id from public.platform_audit where action='finance_hold_capture_requested'")), [{ actor_id: admin.id, target_id: holdJob }]);
  // The ledger is opened by the existing function, as the dossier's customer — service only, right customer only.
  await denied(asUser(db, operator, "select public.begin_guest_settlement_for($1,$2) v", [holdJob, other.id]), "42501");
  await denied(service("select public.begin_guest_settlement_for($1,$2) v", [holdJob, client.id]), "P0002");
  await db.exec("delete from public.action_limits");
  const ledgerId = await service("select public.begin_guest_settlement_for($1,$2) v", [holdJob, other.id]);
  eq(await one("select actor_id,amount_cents,status from public.guest_settlements where id=$1", [ledgerId]), { actor_id: other.id, amount_cents: 10850, status: "processing" });
  eq(await service("select public.begin_guest_settlement_for($1,$2) v", [holdJob, other.id]), ledgerId); // replay: same ledger
  eq((await one("select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),'none') v")).v, "none");
  // A renewed hold keeps its retired ledger: the dossier stays listed once, with the active ledger.
  await db.exec("begin");
  await db.exec("set local session_replication_role = replica");
  await db.query("update public.guest_settlements set status='needs_review',retired_at=now() where id=$1", [ledgerId]);
  eq((await rows("select intervention_id,settlement_status from public.pending_hold_settlements()")), [{ intervention_id: holdJob, settlement_status: null }]);
  await db.query("insert into public.guest_settlements(intervention_id,actor_id,quote_id,artisan_id,request_id,session_id,intent_id,authorized_max,amount_cents,amendments,status,generation) select intervention_id,actor_id,quote_id,artisan_id,gen_random_uuid(),'cs_test_QARenewed','pi_QARenewed',authorized_max,amount_cents,amendments,'processing',2 from public.guest_settlements where id=$1", [ledgerId]);
  eq((await rows("select intervention_id,settlement_status from public.pending_hold_settlements()")), [{ intervention_id: holdJob, settlement_status: "processing" }]);
  await db.exec("rollback");

  // A hold capture in flight freezes the artisan's account: the mode switch is refused as a whole, nothing is cleared.
  await denied(db.query("select public.set_stripe_mode(false,true)"), "P0001");
  eq((await one("select public.stripe_operations_state() v")).v.live_mode, true);

  console.log(`PASS: stripe readiness SQL review (${checks} checks)`);
} finally { await db.close(); }
