import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { freshDatabase, upgradeDatabase } from "./phase2-lot-a-http-harness.mjs";

const migration = "20261227000200";
const db = await freshDatabase({ before: migration });
const one = async (sql, args=[]) => (await db.query(sql, args)).rows[0]?.v;
const artisan = randomUUID(), customer = randomUUID();
async function checkout(tag) {
  const job = await one("insert into public.interventions(client_id,artisan_id,category,description,address,postal_code,city,urgency,status,estimate_min_cents,estimate_max_cents) values($1,$2,'panel','QA panne synthétique','QA adresse','97200','QA ville','scheduled','completed',10000,20000)returning id v",[customer,artisan]);
  const quote = await one(`insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_rate,tax_cents,total_cents,status) values($1,$2,'[{"label":"QA prestation","quantity":1,"unit_price_cents":10000}]',10000,20,2000,12000,'accepted') returning id v`,[job,artisan]);
  const session="cs_test_"+tag;
  await db.query("insert into public.platform_checkouts(quote_id,intervention_id,actor_id,artisan_id,amount_cents,amendments,account_id,return_origin,fee_bps,fee_cents,status,session_id,expires_at)values($1,$2,$3,$4,12000,'[]','acct_QA','https://app.test',1500,1800,'open',$5,clock_timestamp()+interval'1hour')",[quote,job,customer,artisan,session]);
  const id = await one("insert into public.payments(quote_id,session_id,total_cents,currency,status,method)values($1,$2,12000,'eur','pending','stripe')returning id v",[quote,session]);
  await db.query("select public.confirm_stripe_payment($1,'checkout.session.completed',$2,$3,12000,'eur')",["evt_"+tag,session,quote]);
  return { id, job };
}
try {
  for (const [id,role] of [[customer,"client"],[artisan,"artisan"]])
    await db.query("insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,$2,$3,now())",[id,{role,full_name:"QA"},role+"@example.invalid"]);
  await db.query("update public.profiles set stripe_account_id='acct_QA' where id=$1",[artisan]);
  await db.exec("update saved_payment_private.checkout_control set live_mode=false");
  await checkout("old");
  await upgradeDatabase(db,migration);
  const claim = () => one("select public.claim_artisan_stripe_fees(false) v");
  assert.equal(await claim(),undefined);
  const payment = await checkout("new");
  await db.exec("set role authenticated");
  await assert.rejects(claim(),{code:"42501"});
  await assert.rejects(db.query("select * from artisan_fee_private.queue"),{code:"42501"});
  await db.exec("reset role; set role service_role");
  assert.equal(await one("select public.claim_artisan_stripe_fees(true) v"),undefined);
  const source = await claim();
  assert.equal(source.payment_id,payment.id);
  assert.equal(await claim(),undefined);
  const save = (snapshot, fee=205) => one("select public.record_artisan_stripe_fee($1,'pi_QA','ch_QA','txn_QA',$2) v",[snapshot,fee]);
  await assert.rejects(save({...source,artisan_id:customer}),{code:"22023"});
  assert.equal(await save(source),true);
  assert.equal(await save(source),false);
  await assert.rejects(save(source,206),{code:"22023"});
  const collectible = (live=false) => one("select public.artisan_stripe_fee_collectible($1,$2) v",[payment.id,live]);
  assert.equal(await collectible(),true);
  assert.equal(await collectible(true),false);
  const proof=await one("select public.artisan_stripe_fee_proof($1,false) v",[payment.id]);
  assert.deepEqual(proof,{source,fee:205,charge:"ch_QA",intent:"pi_QA",transaction:"txn_QA"});
  await db.exec("reset role");
  assert.deepEqual((await db.query("select artisan_id,amount_cents,kind,status from public.artisan_dues")).rows,[{artisan_id:artisan,amount_cents:205,kind:"stripe_fee",status:"due"}]);
  assert.equal(await one("select total_cents v from public.payments where id=$1",[payment.id]),12000);
  await db.query("insert into public.platform_refund_requests(request_id,payment_id,amount_cents,currency,reason,content_fingerprint,requested_by) values(gen_random_uuid(),$1,100,'eur','Remboursement QA',repeat('a',32),$2)",[payment.id,customer]);
  assert.equal(await collectible(),false);
  assert.equal(await one("select status v from public.artisan_dues where payment_id=$1",[payment.id]),"disputed");
  const inflight = await checkout("inflight");
  const second = await claim();
  assert.equal(second.payment_id,inflight.id);
  assert.equal(await one("select public.record_artisan_stripe_fee($1,'pi_second','ch_second','txn_second',187) v",[second]),true);
  await db.query("update public.artisan_dues set status='processing' where payment_id=$1",[inflight.id]);
  await db.query("insert into public.platform_refund_requests(request_id,payment_id,amount_cents,currency,reason,content_fingerprint,requested_by) values(gen_random_uuid(),$1,100,'eur','Remboursement QA',repeat('b',32),$2)",[inflight.id,customer]);
  assert.equal(await one("select status v from public.artisan_dues where payment_id=$1",[inflight.id]),"processing");
  assert.equal(await one("select public.artisan_stripe_fee_collectible($1,false) v",[inflight.id]),false);
  console.log("PASS: new paid cards only, private mode-bound queue, exact artisan, no duplicate, customer total untouched, refund freeze");
} finally { await db.close(); }
