import test from "node:test";
import assert from "node:assert/strict";
import {loadModule,fakeServerHelpers,ApiError} from "../documents/harness";
const A="10000000-0000-4000-8000-000000000009",Q="20000000-0000-4000-8000-000000000001",J="30000000-0000-4000-8000-000000000001",L="40000000-0000-4000-8000-000000000001",ART="50000000-0000-4000-8000-000000000001",ORIGIN="https://preview.example.test";
function fixture(opts:{lostCreate?:boolean;lostBind?:boolean;age?:number;clockDelay?:number;badLedger?:unknown;badSession?:Record<string,unknown>;existing?:boolean;sessionStatus?:string;auth?:boolean;guardError?:string;configured?:boolean;fee?:number;reissueAfterExpiry?:boolean;revokeOnRetrieve?:boolean;revokeOnBind?:boolean;savedCustomer?:boolean;wrongCustomer?:boolean;recipient?:"missing"|"inactive";status?:string;otherPayer?:boolean}={}){
 let revoked=false;let creates=0,binds=0,lostCreate=opts.lostCreate,lostBind=opts.lostBind,providerStatus=opts.sessionStatus??"open";const calls:any[]=[];const sessions=new Map<string,any>();
 const state:any={id:L,quote_id:Q,intervention_id:J,actor_id:A,artisan_id:ART,amount_cents:15000,currency:"eur",amendments:[{id:"60000000-0000-4000-8000-000000000001",version:1,total_cents:3000}],account_id:"acct_QA",fee_bps:null,fee_cents:null,return_origin:null,status:opts.status??(opts.existing?"open":"preparing"),session_id:opts.existing?"cs_test_QA":null,created_at:new Date(Date.now()-(opts.age??0)).toISOString(),expires_at:null,paid_at:null};
 const saved = opts.savedCustomer ? { id: "cus_SAVED", binding_id: "70000000-0000-4000-8000-000000000001" } : null;
 const session=()=>({id:state.id===L?"cs_test_QA":"cs_test_QA_NEW",object:"checkout.session",mode:"payment",livemode:false,client_reference_id:Q,metadata:{quote_id:Q,platform_checkout_id:state.id},currency:"eur",amount_total:15000,status:providerStatus,customer:saved?.id??null,payment_status:"unpaid",url:"https://checkout.stripe.com/c/pay/QA",expires_at:Math.floor(Date.parse(state.created_at)/1000)+86400,...opts.badSession});
 if(opts.existing){state.fee_bps=2000;state.fee_cents=3000;state.return_origin=ORIGIN;sessions.set("cs_test_QA",session());}
 const stripe:any={customers:{retrieve:async(id:string)=>({id,livemode:false,metadata:{saved_customer_binding:opts.wrongCustomer?"wrong":saved?.binding_id}})},v2:{core:{accounts:{retrieve:async(id:string)=>{calls.push({op:"account",id});if(opts.clockDelay){const advanced=Date.now()+opts.clockDelay;Date.now=()=>advanced;}return{id,configuration:{recipient:{capabilities:{stripe_balance:{stripe_transfers:{status:opts.recipient==="inactive"?"pending":"active"}}}}}}}}}},checkout:{sessions:{retrieve:async(id:string)=>{calls.push({op:"retrieve",id});if(opts.revokeOnRetrieve)revoked=true;return sessions.get(id)??session()},create:async(body:any,key:any)=>{calls.push({op:"create",body,key});if(!sessions.has(key.idempotencyKey)){creates++;sessions.set(key.idempotencyKey,session());}if(lostCreate){lostCreate=false;throw Error("PRIVATE_PROVIDER_UNKNOWN");}return sessions.get(key.idempotencyKey)}}}};
 const other={id:L,actor_id:ART,status:"preparing",created_at:state.created_at};
 const query:any={select:()=>query,eq:()=>query,is:()=>query,in:()=>query,maybeSingle:async()=>({data:other,error:null})};
 const admin={from:()=>query,rpc:async(name:string,p:any)=>{calls.push({op:name,p});if(name==="platform_checkout_source")return opts.recipient==="missing"?{data:null,error:{code:"P0001",message:"Recipient account not ready"}}:{data:{account_id:"acct_QA",job_status:"completed"},error:null};if(name==="platform_checkout_with_customer_private"&&revoked)return{data:null,error:{code:"42501"}};if(name==="platform_checkout_with_customer_private")return{data:{ledger:opts.badLedger??{...state},saved_customer:saved},error:null};if(name==="qualify_platform_checkout"){state.fee_bps=p.p_fee;state.fee_cents=Math.round(state.amount_cents*p.p_fee/10000);state.return_origin=p.p_origin;}if(name==="bind_platform_checkout"){if(opts.revokeOnBind)revoked=true;binds++;state.session_id=p.p_session;state.status="open";state.expires_at=p.p_expires;sessions.set(state.session_id,session());if(lostBind){lostBind=false;throw Error("PRIVATE_BIND_UNKNOWN");}}if(name==="reconcile_platform_checkout")state.status=p.p_state;return{data:null,error:null}}};
 const db={rpc:async(name:string,p:any)=>{calls.push({op:name,p});if(name==="begin_platform_checkout_with_saved_customer"&&opts.otherPayer&&state.status!=="expired")return{data:null,error:{code:"P0001",message:"Checkout snapshot changed"}};if(name==="begin_platform_checkout_with_saved_customer"&&state.status==="expired"&&opts.reissueAfterExpiry){state.id="40000000-0000-4000-8000-000000000002";state.status="preparing";state.session_id=null;state.created_at=new Date().toISOString();state.expires_at=null;state.fee_bps=null;state.fee_cents=null;state.return_origin=null;providerStatus="open";}return{error:opts.guardError?{code:opts.guardError}:null,data:name==="begin_platform_checkout_with_saved_customer"?state.id:null}}};
 const m=loadModule("app/api/payments/checkout/route.ts",{"node:process":{env:{STRIPE_SECRET_KEY:"sk_test_FAKE"}},"@/lib/supabase/server":{...fakeServerHelpers({db,authenticated:opts.auth}),adminClient:()=>admin},"@/lib/supabase/stripe":{stripeClient:()=>{calls.push({op:"configured"});if(opts.configured===false)throw new ApiError(503,"Configuration requise");return stripe;},appUrl:()=>ORIGIN,commissionBps:()=>opts.fee??2000}});
 const raw=(r:Request)=>(m.POST as(r:Request)=>Promise<Response>)(r);const request=(body:any={quote_id:Q},origin=ORIGIN)=>raw(new Request(ORIGIN+"/api/payments/checkout",{method:"POST",headers:{Origin:origin},body:JSON.stringify(body)}));
 return{request,raw,calls,state,creates:()=>creates,binds:()=>binds};
}
async function check(r:Response,status:number){assert.equal(r.status,status);assert.equal(r.headers.get("cache-control"),"private, no-store");assert.equal(r.headers.get("referrer-policy"),"no-referrer");if(status===503)assert.equal(r.headers.get("retry-after"),"2");const s=await r.text();assert.doesNotMatch(s,/PRIVATE_|acct_|platform_checkout|fee_bps|actor_id/);return JSON.parse(s);}
test("real Checkout uses server total including amendments, qualified destination/fee, durable ledger then bound session",async()=>{const f=fixture();assert.deepEqual(await check(await f.request(),200),{url:"https://checkout.stripe.com/c/pay/QA"});assert.equal(f.creates(),1);assert.equal(f.binds(),1);const c=f.calls.find(c=>c.op==="create");assert.equal(c.body.line_items[0].price_data.unit_amount,15000);assert.equal(c.body.payment_intent_data.application_fee_amount,3000);assert.equal(c.body.payment_intent_data.transfer_data.destination,"acct_QA");assert.equal(c.key.idempotencyKey,`platform-checkout:${L}`);assert.ok(f.calls.findIndex(c=>c.op==="qualify_platform_checkout")<f.calls.findIndex(c=>c.op==="create"));await f.request();assert.equal(f.creates(),1);assert.equal(f.binds(),1)});
test("Checkout preserves the provider fragment on initial creation and resume", async () => {
  const url = "https://checkout.stripe.com/c/pay/cs_test_QA#fidkdWxOYH%2FM2F8";
  const f = fixture({ badSession: { url } });
  assert.deepEqual(await check(await f.request(), 200), { url });
  assert.deepEqual(await check(await f.request(), 200), { url });
  assert.equal(f.creates(), 1);
});
test("a personal saved Customer is checked and reused through the same Checkout key", async () => {
  const f = fixture({ savedCustomer: true, lostCreate: true });
  await check(await f.request(), 503);
  await check(await f.request(), 200);
  const bodies = f.calls.filter(c => c.op === "create").map(c => c.body);
  assert.deepEqual(bodies[0], bodies[1]);
  assert.equal(bodies[0].customer, "cus_SAVED");
  assert.deepEqual(Array.from(bodies[0].saved_payment_method_options.allow_redisplay_filters), ["always", "unspecified"]);
  assert.equal(bodies[0].line_items[0].price_data.unit_amount, 15000);
  assert.equal(f.creates(), 1);
  const plain = fixture();
  await check(await plain.request(), 200);
  assert.equal(plain.calls.find(c => c.op === "create").body.customer, undefined);
});
test("wrong saved customer proof and a Checkout issued to another customer both fail closed", async () => {
  const wrong = fixture({ savedCustomer: true, wrongCustomer: true });
  await check(await wrong.request(), 503);
  assert.equal(wrong.creates(), 0);
  const other = fixture({ savedCustomer: true, badSession: { customer: "cus_other" } });
  await check(await other.request(), 503);
  assert.equal(other.binds(), 0);
});
test("lost create response retries exact persisted key and never creates a second provider session",async()=>{const f=fixture({lostCreate:true});await check(await f.request(),503);assert.equal(f.state.session_id,null);await check(await f.request(),200);assert.equal(f.creates(),1);assert.equal(f.calls.filter(c=>c.op==="create").length,2);assert.deepEqual(JSON.parse(JSON.stringify(f.calls.filter(c=>c.op==="create").map(c=>c.body)))[0],JSON.parse(JSON.stringify(f.calls.filter(c=>c.op==="create").map(c=>c.body)))[1]);});
test("lost bind acknowledgment retrieves stored session on retry, no second create",async()=>{const f=fixture({lostBind:true});await check(await f.request(),503);assert.equal(f.state.status,"open");await check(await f.request(),200);assert.equal(f.creates(),1);assert.equal(f.binds(),1)});
test("paiement.1 : clé de création trop ancienne ou vérification trop lente ⇒ aucune création, aucun « à vérifier », délai annoncé",async()=>{for(const options of[{age:23*3600000},{age:24.4*3600000},{age:3600000,status:"needs_review"},{age:22.9*3600000,clockDelay:0.2*3600000}]){const originalNow=Date.now;try{const f=fixture(options);const body=await check(await f.request(),409);assert.match(body.error,/se clôture toute seule\. Rien n’a été débité ; réessayez dans/);assert.equal(f.creates(),0);assert.equal(f.state.status,options.status??"preparing");assert.equal(f.calls.some(c=>c.op==="reconcile_platform_checkout"),false)}finally{Date.now=originalNow}}});
test("paiement.1 : après 24 h 30 sans session, l’essai est libéré et le même clic ouvre un nouveau paiement",async()=>{for(const status of["preparing","needs_review"]){const f=fixture({age:24.6*3600000,status,reissueAfterExpiry:true});await check(await f.request(),200);const released=f.calls.find(c=>c.op==="reconcile_platform_checkout");assert.deepEqual({...released.p},{p_id:L,p_actor:A,p_session:null,p_state:"expired"});assert.equal(f.calls.find(c=>c.op==="create").key.idempotencyKey,"platform-checkout:40000000-0000-4000-8000-000000000002");assert.equal(f.creates(),1)}});
test("paiement.1 : l’essai abandonné par un autre payeur suit le même délai, puis ne bloque plus le payeur actuel",async()=>{
 const f=fixture({otherPayer:true,age:25*3600000,reissueAfterExpiry:true});await check(await f.request(),200);
 assert.deepEqual({...f.calls.find(c=>c.op==="reconcile_platform_checkout").p},{p_id:L,p_actor:ART,p_session:null,p_state:"expired"});
 const young=fixture({otherPayer:true,age:3600000});const body=await check(await young.request(),409);
 assert.match(body.error,/réessayez dans 24 heures/);assert.equal(young.calls.some(c=>c.op==="reconcile_platform_checkout"),false);assert.equal(young.creates(),0);
});
test("paiement.1 et paiement.2 : compte de versement absent ou inactif ⇒ refus clair, artisan prévenu, aucun paiement commencé",async()=>{for(const recipient of["missing","inactive"]as const){const f=fixture({recipient});const body=await check(await f.request(),409);assert.match(body.error,/compte de règlement de l’artisan/);assert.equal(f.calls.some(c=>c.op==="begin_platform_checkout_with_saved_customer"),false);assert.deepEqual({...f.calls.find(c=>c.op==="notify_recipient_account_required").p},{p_quote:Q})}});
test("existing completed session waits for bank confirmation, never paid from browser response",async()=>{const f=fixture({existing:true,sessionStatus:"complete"});await check(await f.request(),409);assert.equal(f.state.status,"awaiting_bank");assert.equal(f.creates(),0);assert.equal(f.calls.some(c=>c.op==="confirm_stripe_payment"),false)});
test("malformed ledger and mismatched provider/session/url/currency/environment cannot bind or leak",async()=>{for(const badLedger of [{},{id:L},{id:L,actor_id:ART}]){const f=fixture({badLedger});await check(await f.request(),503);assert.equal(f.creates(),0)}for(const badSession of [{amount_total:12000},{currency:"usd"},{livemode:true},{metadata:{quote_id:Q,platform_checkout_id:ART}},{url:"https://evil.example.test/pay"},{url:"https://checkout.stripe.com@evil.example.test/"}]){const f=fixture({badSession});await check(await f.request(),503);assert.equal(f.binds(),0)}});
test("strict actor/body/origin gates run before provider mutation; missing Stripe does not create a ledger",async()=>{const a=fixture({auth:false});await check(await a.request(),401);assert.equal(a.calls.length,0);for(const b of[{quote_id:Q,amount_cents:1},{quote_id:Q,account:"acct_ATTACKER"},{quote_id:Q,fee:1},{quote_id:"bad"}]){const f=fixture();await check(await f.request(b),422);assert.equal(f.calls.length,0)}const f=fixture();await check(await f.request(undefined,"https://foreign.example.test"),403);const n=fixture({configured:false});await check(await n.request(),503);assert.equal(n.calls.some(c=>c.op==="begin_platform_checkout_with_saved_customer"),false);await check(await fixture({fee:10000}).request(),503);await check(await fixture({guardError:"P0002"}).request(),404);await check(await fixture({guardError:"P0001"}).request(),409)});

test("only a freshly retrieved expired unpaid session releases a new attempt and creation key",async()=>{const f=fixture({existing:true,sessionStatus:"expired",reissueAfterExpiry:true});await check(await f.request(),200);assert.equal(f.creates(),1);assert.equal(f.calls.find(c=>c.op==="reconcile_platform_checkout").p.p_state,"expired");assert.equal(f.calls.find(c=>c.op==="create").key.idempotencyKey,"platform-checkout:40000000-0000-4000-8000-000000000002");assert.equal(f.state.session_id,"cs_test_QA_NEW")});
test("invalid JSON and oversized body fail explicitly before ledger/provider mutation",async()=>{const f=fixture();await check(await f.raw(new Request(ORIGIN,{method:"POST",body:"{"})),400);await check(await f.raw(new Request(ORIGIN,{method:"POST",body:"x".repeat(65537)})),413);assert.equal(f.calls.length,0)});

test("revoked mandate during provider lookup or bind never returns the checkout URL",async()=>{for(const options of [{existing:true,revokeOnRetrieve:true},{revokeOnBind:true}]){const f=fixture(options);const body=await check(await f.request(),403);assert.equal(body.url,undefined);}});


test("checkout malformed fields return French validation before any financial operation",async()=>{
 for(const body of [null,{}, {quote_id:"bad"},{quote_id:Q,native_test:false},{quote_id:Q,amount_cents:1}]){
  const f=fixture();const result=await check(await f.request(body),422);
  assert.equal(result.error,"La demande de paiement est invalide. Réessayez depuis le devis concerné.");
  assert.equal(f.calls.length,0);
 }
});
