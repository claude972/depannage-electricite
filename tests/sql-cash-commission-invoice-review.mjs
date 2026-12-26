// Isolated PGlite only. Reuse QA billing details from the other invoice reviews.
// No provider, real invoice, ledger entry or live mandate is created.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { freshDatabase, asUser } from "./phase2-lot-a-http-harness.mjs";
import { testMandates } from "./artisan-mandate-fixture.mjs";

const db = await freshDatabase();
const [client, artisan, outside, admin] = Array.from({length:4},()=>({id:randomUUID()}));
const one = async (sql,args=[]) => (await db.query(sql,args)).rows[0];
const call = (user,sql,args=[]) => asUser(db,user,"select public."+sql+" v",args);
const denied = (op,code) => assert.rejects(op,{code});
try {
  for (const user of [client,artisan,outside,admin]) await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())",
    [user.id,user.id+"@example.invalid",{full_name:"Compte Essai",role:user===artisan?"artisan":"client"}]);
  await db.query("update public.profiles set role='admin' where id=$1",[admin.id]);
  await call(artisan,"save_artisan_profile('Electricité QA','12345678901234','EI',0,'12 rue de test QA',array['97200'],array['panel'])");
  await db.query("update public.artisan_profiles set application_status='approved' where user_id=$1",[artisan.id]);
  await db.query("update public.profiles set artisan_approved=true where id=$1",[artisan.id]);
  await testMandates(db,[artisan.id]);
  await db.query("update public.artisan_mandates set sepa_fee_cents=35 where artisan_id=$1",[artisan.id]);
  const {id:job}=await one(`insert into public.interventions(client_id,artisan_id,category,description,address,postal_code,city,urgency,status,estimate_min_cents,estimate_max_cents)
    values($1,$2,'panel','Panne synthétique QA','12 rue de test QA','97200','Commune QA','scheduled','completed',10000,20000)returning id`,[client.id,artisan.id]);
  await db.query(`insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_rate,tax_cents,total_cents,status,accepted_at)
    values($1,$2,'[{"label":"Prestation synthétique QA","quantity":1,"unit_price_cents":10000}]',10000,20,2000,12000,'accepted',now())`,[job,artisan.id]);
  await call(artisan,"declare_onsite_receipt($1)",[job]);
  const due=await one("select * from public.artisan_dues where intervention_id=$1",[job]);
  const request=randomUUID();
  const ready=()=>call(admin,"platform_invoice_readiness('platform_commission',$1)",[due.payment_id]);
  const issue=(user=admin,key=request)=>call(user,"platform_issue_invoice($1,'platform_commission',$2)",[key,due.payment_id]);
  assert.ok((await ready()).missing.includes("commission_not_confirmed"));
  await call(client,"respond_cash_commission($1,true)",[job]);
  const attempt=await one("select * from public.reserve_artisan_debit($1,false,false)",[due.id]);
  assert.deepEqual([due.amount_cents,attempt.amount_cents,attempt.sepa_fee_cents],[1800,1835,35]);
  await db.query("update public.artisan_debit_attempts set intent_id='pi_QAonly' where id=$1",[attempt.id]);
  await denied(issue(),"P0001");
  await db.query("select public.record_artisan_debit($1,'pi_QAonly','paid')",[attempt.id]);
  assert.ok((await ready()).missing.includes("platform_issuer"));
  await call(admin,"platform_set_setting('invoice_issuer',$1,null)",[{legal_name:"Plateforme synthétique QA",siret:"98765432109876",address:"16 rue de test QA",vat_number:null,commission_vat_rate:20}]);
  const r=await ready();
  assert.equal(r.ready,true,JSON.stringify(r.missing));
  assert.deepEqual([r.preview.total_cents,r.preview.tax_cents,r.preview.subtotal_cents,r.preview.ledger_entry_id,r.preview.payment_method],[1800,300,1500,null,"sepa_debit"]);
  assert.equal(JSON.stringify(r).includes("pi_QAonly"),false);
  for (const patch of ["intent_id=null","status='failed'","live=true","amount_cents=1800","method_id='pm_wrong'","checked_at=null"]) {
    await db.exec("begin");
    try {
      await db.query("update public.artisan_debit_attempts set "+patch+" where id=$1",[attempt.id]);
      await db.query("select set_config('request.jwt.claim.sub',$1,true)",[admin.id]);
      assert.ok((await one("select public.platform_invoice_readiness('platform_commission',$1) v",[due.payment_id])).v.missing.includes("commission_not_confirmed"),patch);
    } finally { await db.exec("rollback"); }
  }
  await denied(issue(artisan),"42501");
  await denied(issue({...admin,aal:"aal1"}),"PT403");
  const {invoice}=await issue();
  assert.equal(invoice.total_cents,1800);
  assert.equal((await one("select debit_attempt_id from public.platform_invoice_facts where invoice_id=$1",[invoice.id])).debit_attempt_id,attempt.id);
  const service=await call(admin,"platform_invoice_readiness('service',$1)",[due.payment_id]);
  assert.deepEqual([service.preview.payment_method,service.preview.total_cents],["on_site_declared",12000]);
  assert.equal((await issue()).replayed,true);
  await denied(issue(admin,randomUUID()),"P0001");
  const facts=user=>call(user,"invoice_facts($1)",[invoice.id]);
  const frozen=await facts(artisan);
  assert.deepEqual(await facts(admin),frozen);
  assert.equal("debit_attempt_id" in frozen,false);
  const page=await call(artisan,"customer_invoice_page(null,null,$1,null,'platform_commission')",[job]);
  assert.deepEqual(page.invoices.map(i=>i.id),[invoice.id]);
  assert.equal(frozen.payment_method,"sepa_debit");
  assert.equal(Date.parse(frozen.payment_settled_at),(await one("select paid_at from public.artisan_dues where id=$1",[due.id])).paid_at.getTime());
  const doc=(user,id)=>call(user,"customer_invoice_document($1)",[id]);
  assert.equal((await doc(artisan,invoice.id)).invoice.id,invoice.id);
  for(const user of [client,outside]) await denied(doc(user,invoice.id),"P0002");
  assert.equal((await one("select count(*)::int n from public.notifications where recipient_id=$1 and payload->>'invoice_id'=$2",[artisan.id,invoice.id])).n,1);
  await db.query("select public.record_artisan_debit($1,'pi_QAonly','disputed')",[attempt.id]);
  assert.ok((await ready()).missing.includes("commission_not_confirmed"));
  assert.deepEqual(await facts(artisan),frozen);
  const credit=await call(admin,"platform_issue_credit_note($1,$2,1000,'Avoir synthétique QA pour contrôle')",[randomUUID(),invoice.id]);
  assert.equal((await doc(artisan,credit.invoice.id)).invoice.related_invoice_id,invoice.id);
  assert.equal((await one("select count(*)::int n from public.platform_ledger_entries where payment_id=$1",[due.payment_id])).n,0);
  console.log("PASS: verified SEPA cash commission only, no bank fee invoiced, no phantom settlement, roles, MFA, replay, immutable facts and credit note");
} finally { await db.close(); }
