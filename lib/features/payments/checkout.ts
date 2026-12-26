import { env } from "node:process";
import { z } from "zod";
import { authenticatedClient, adminClient, ApiError, assertOrigin, dbError } from "@/lib/supabase/server";
import { uuid, validated } from "@/lib/supabase/validation";
import { stripeClient, appUrl, commissionBps } from "@/lib/supabase/stripe";
import { safeCheckoutUrl } from "@/lib/shared/stripe-checkout-url";
import { recipientTransfersActive } from "./payout-account";

/** Second Checkout on a settled dossier (stale tab, double submit after the payment). */
export const CHECKOUT_ALREADY_SETTLED = "Ce dossier est déjà réglé. Aucun nouveau paiement n’a été lancé et rien de plus n’a été débité.";
/** Known server refusals before any provider call, told as they are (never « the dossier
 * changed, refresh »): nothing is debited and the payer knows what unblocks the payment. */
export const CHECKOUT_REFUSALS: Record<string, string> = {
  "Recipient account not ready": "Le paiement n’est pas encore ouvert : le compte de règlement de l’artisan doit d’abord être validé par la plateforme. Rien n’a été débité ; réessayez plus tard ou contactez l’assistance.",
  "Accepted completed work required": "Le paiement s’ouvre une fois le devis accepté et l’intervention terminée par l’artisan. Rien n’a été débité.",
  "Conflicting settlement method": "Un autre mode de règlement est déjà engagé pour ce dossier. Rien n’a été débité ; contactez l’assistance pour le finaliser.",
  "Payment already settled": CHECKOUT_ALREADY_SETTLED,
  "Invalid agreed amount": "Le montant convenu de ce dossier doit être vérifié avant paiement. Rien n’a été débité ; contactez l’assistance.",
};
export function checkoutDbError(error: { code?: string; message?: string } | null | undefined) {
  if (error?.code === "P0001" && error.message && CHECKOUT_REFUSALS[error.message])
    throw new ApiError(409, CHECKOUT_REFUSALS[error.message]);
  dbError(error as Parameters<typeof dbError>[0]);
}

export const PAYMENT_HEADERS={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"};
const cents=z.number().int().positive().max(2147483647);
const date=z.string().refine(s=>/^\d{4}-\d{2}-\d{2}T/.test(s)&&Number.isFinite(Date.parse(s)));
const source=z.object({id:uuid,quote_id:uuid,intervention_id:uuid,actor_id:uuid,artisan_id:uuid,amount_cents:cents,currency:z.literal("eur"),amendments:z.array(z.object({id:uuid,version:z.number().int().positive(),total_cents:cents}).strict()).max(10000),account_id:z.string().regex(/^acct_[A-Za-z0-9]{1,200}$/),return_origin:z.string().nullable(),fee_bps:z.number().int().min(0).max(9999).nullable(),fee_cents:z.number().int().nonnegative().nullable(),status:z.enum(["preparing","open","awaiting_bank","paid","expired","needs_review"]),session_id:z.string().regex(/^cs_[A-Za-z0-9_]{1,240}$/).nullable(),created_at:date,expires_at:date.nullable(),paid_at:date.nullable()}).strict().superRefine((v,ctx)=>{
 if((v.fee_bps===null)!==(v.fee_cents===null)||(v.fee_bps!==null&&(v.return_origin===null||v.fee_cents!==Math.round(v.amount_cents*v.fee_bps/10000)||v.fee_cents>=v.amount_cents)))ctx.addIssue({code:"custom",message:"Invalid financial qualification"});
 if(v.return_origin!==null&&!safeOrigin(v.return_origin))ctx.addIssue({code:"custom",message:"Invalid return origin"});
 if(v.status!=="preparing"&&v.status!=="needs_review"&&!v.session_id)ctx.addIssue({code:"custom",message:"Missing session"});
});
export type CheckoutLedger=z.infer<typeof source>;
const checkoutContext = z.object({
  ledger: z.unknown(),
  saved_customer: z.object({ id: z.string().regex(/^cus_[A-Za-z0-9]{1,200}$/), binding_id: uuid }).strict().nullable(),
}).strict();
type CheckoutContext = CheckoutLedger & { savedCustomer: z.infer<typeof checkoutContext>["saved_customer"] };
const unavailable=()=>new ApiError(503,"Le paiement ne peut pas être vérifié pour le moment. Réessayez depuis le même dossier.");
const conflict=()=>new ApiError(409,"Le règlement doit être vérifié avant une nouvelle tentative. Actualisez le dossier ou contactez l’assistance.");
/** A ledger without a bound session: its Checkout address was never given to the payer. Stripe keeps
 * the creation key for 24 h and a lost session expires 24 h after the ledger, so the same ledger is
 * reused for 23 h, nothing is attempted until 24 h 30, then it is released and a new one starts. */
export const SESSIONLESS_REUSE_MS=23*3600000,SESSIONLESS_RELEASE_MS=24.5*3600000;
export function sessionlessCheckoutStep(status:"preparing"|"needs_review",createdAt:number,now:number):"create"|"wait"|"release"{
 const age=now-createdAt;
 if(age>=SESSIONLESS_RELEASE_MS)return"release";
 return status==="preparing"&&age<SESSIONLESS_REUSE_MS?"create":"wait";
}
export function checkoutClosingMessage(createdAt:number,now:number){
 const hours=Math.max(1,Math.ceil((createdAt+SESSIONLESS_RELEASE_MS-now)/3600000));
 return `La tentative de paiement précédente n’a pas abouti et se clôture toute seule. Rien n’a été débité ; réessayez dans ${hours===1?"une heure":`${hours} heures`} environ.`;
}
const closing=(l:{created_at:string})=>new ApiError(409,checkoutClosingMessage(Date.parse(l.created_at),Date.now()));
function safeOrigin(s:string){try{const u=new URL(s);return u.origin===s&&!u.username&&!u.password&&(u.protocol==="https:"||(u.protocol==="http:"&&["localhost","127.0.0.1"].includes(u.hostname)));}catch{return false}}
export function checkoutConfigurationAvailable(env:Record<string,string|undefined>){
 const key=env.STRIPE_SECRET_KEY??"",rate=Number(env.PLATFORM_FEE_BPS);let origin:string|null=null;try{origin=new URL(env.NEXT_PUBLIC_APP_URL??"").origin;}catch{}
 return /^(sk|rk)_(test|live)_/.test(key)&&(!/^(sk|rk)_live_/.test(key)||env.STRIPE_LIVE_PAYMENTS_ENABLED==="true")&&!!env.PLATFORM_FEE_BPS&&Number.isInteger(rate)&&rate>=0&&rate<10000&&!!origin&&safeOrigin(origin);
}
function ledger(value:unknown,actor:string,id:string,quote:string){const p=source.safeParse(value);if(!p.success||p.data.actor_id!==actor||p.data.id!==id||p.data.quote_id!==quote||Date.parse(p.data.created_at)>Date.now()+30000)throw unavailable();return p.data;}

type Db=ReturnType<typeof adminClient>;
async function read(admin: Db, actor: string, id: string, quote: string, live: boolean): Promise<CheckoutContext> {
  const r = await admin.rpc("platform_checkout_with_customer_private", { p_id: id, p_actor: actor, p_live: live });
  dbError(r.error);
  const parsed = checkoutContext.safeParse(r.data);
  if (!parsed.success) throw unavailable();
  return { ...ledger(parsed.data.ledger, actor, id, quote), savedCustomer: parsed.data.saved_customer };
}
/** Tells the artisan, once per dossier, that a payer is waiting for the payout account. Never blocks the refusal. */
async function recipientNotReady(admin:Db,quote:string):Promise<never>{
 try{const r=await admin.rpc("notify_recipient_account_required",{p_quote:quote});if(r.error)console.warn("Recipient account notice not recorded",{code:r.error.code});}catch{console.warn("Recipient account notice not recorded");}
 throw new ApiError(409,CHECKOUT_REFUSALS["Recipient account not ready"]);
}
type CheckoutStripe=ReturnType<typeof stripeClient>;
async function transfersActive(stripe:CheckoutStripe,accountId:string){
 return recipientTransfersActive(await stripe.v2.core.accounts.retrieve(accountId,{include:["configuration.recipient"]}),accountId);
}
async function reconcile(admin:Db,l:Pick<CheckoutLedger,"id"|"actor_id"|"session_id">,state:"expired"|"awaiting_bank"|"needs_review"){const r=await admin.rpc("reconcile_platform_checkout",{p_id:l.id,p_actor:l.actor_id,p_session:l.session_id,p_state:state});dbError(r.error)}
/** The quote is held by an attempt that is not this payer's (the organization named another payer since).
 * That payer may never come back: without a session, it follows the same delay as one's own attempt. */
async function releaseOtherSessionless(admin:Db,quote:string):Promise<boolean>{
 const r=await admin.from("platform_checkouts").select("id,actor_id,status,created_at").eq("quote_id",quote).is("session_id",null).in("status",["preparing","needs_review"]).maybeSingle();dbError(r.error);
 const p=z.object({id:uuid,actor_id:uuid,status:z.enum(["preparing","needs_review"]),created_at:date}).safeParse(r.data);if(!p.success)return false;
 if(sessionlessCheckoutStep(p.data.status,Date.parse(p.data.created_at),Date.now())!=="release")throw closing(p.data);
 await reconcile(admin,{...p.data,session_id:null},"expired");return true;
}
function checkSession(s:any,l:CheckoutContext,live:boolean){
 if(!s||s.object!=="checkout.session"||s.mode!=="payment"||s.livemode!==live||s.client_reference_id!==l.quote_id||s.metadata?.quote_id!==l.quote_id||s.metadata?.platform_checkout_id!==l.id||s.currency!==l.currency||s.amount_total!==l.amount_cents||typeof s.id!=="string"||!/^cs_[A-Za-z0-9_]{1,240}$/.test(s.id)||(l.session_id!==null&&s.id!==l.session_id)||!Number.isSafeInteger(s.expires_at)||s.expires_at*1000<=Date.parse(l.created_at)||s.expires_at*1000>Date.parse(l.created_at)+25*3600000)throw unavailable();
 if(!["open","complete","expired"].includes(s.status)||!["unpaid","paid","no_payment_required"].includes(s.payment_status)||s.payment_status==="no_payment_required")throw unavailable();
 if (l.savedCustomer && s.customer !== l.savedCustomer.id) throw unavailable();
 return s;
}

/** Reads/creates a Checkout with a durable SQL snapshot before provider mutation.
 * Lost replies reuse ledger-ID idempotency within a conservative 23-hour window.
 * No browser amount, recipient, commission, actor or redirect is accepted. */
export async function createQuoteCheckout(request:Request){
 try{
  assertOrigin(request);const{db,user}=await authenticatedClient(request);const input=await validated(request,z.object({quote_id:uuid,native_test:z.literal(true).optional()}).strict(),"La demande de paiement est invalide. Réessayez depuis le devis concerné.");const quote_id=input.quote_id.toLowerCase();
  if(input.native_test&&!/^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY??""))
    throw new ApiError(503,"Le paiement Stripe de test est indisponible.");
  const guard=await db.rpc("guard_phone_booking_checkout",{p_quote_id:quote_id});checkoutDbError(guard.error);
  // Config errors precede any durable financial intent/provider operation.
  const stripe=stripeClient(),origin=appUrl(),fee=commissionBps();
  if(fee>=10000)throw new ApiError(503,"Les conditions de commission doivent être vérifiées avant paiement.");
  const live=/^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY??"");const admin=adminClient();
  // The recipient is verified BEFORE any ledger exists: an artisan who has not finished the payout
  // account must not leave a frozen dossier behind. Same refusals, same order, as the ledger writer.
  const before=await admin.rpc("platform_checkout_source",{p_quote:quote_id,p_actor:user.id});
  if(before.error?.code==="P0001"&&before.error.message==="Recipient account not ready")await recipientNotReady(admin,quote_id);
  checkoutDbError(before.error);
  const planned=z.object({account_id:z.string().regex(/^acct_[A-Za-z0-9]{1,200}$/),job_status:z.string()}).safeParse(before.data);if(!planned.success)throw unavailable();
  if(planned.data.job_status==="completed"&&!await transfersActive(stripe,planned.data.account_id))await recipientNotReady(admin,quote_id);
  // At most one verified expiry followed by one new attempt per HTTP request.
  for(let cycle=0;cycle<2;cycle++){
   const begun=await db.rpc("begin_platform_checkout_with_saved_customer",{p_quote_id:quote_id,p_live:live});
   if(begun.error?.code==="P0001"&&begun.error.message==="Checkout snapshot changed"&&await releaseOtherSessionless(admin,quote_id))continue;
   checkoutDbError(begun.error);if(!uuid.safeParse(begun.data).success)throw unavailable();
   let l=await read(admin,user.id,begun.data,quote_id,live);
   if(l.status==="paid")throw new ApiError(409,CHECKOUT_ALREADY_SETTLED);
   if(["awaiting_bank","expired"].includes(l.status)||(l.status==="needs_review"&&l.session_id))throw conflict();
   if(l.session_id){
    const s=checkSession(await stripe.checkout.sessions.retrieve(l.session_id),l,live);
    if(s.status==="open"&&s.payment_status==="unpaid"){if(!safeCheckoutUrl(s.url))throw unavailable();await read(admin,user.id,l.id,quote_id,live);return Response.json({url:s.url},{headers:PAYMENT_HEADERS});}
    if(s.status==="expired"&&s.payment_status==="unpaid"){await reconcile(admin,l,"expired");continue;}
    if(s.status==="complete"){await reconcile(admin,l,"awaiting_bank");throw conflict();}
    throw unavailable();
   }
   // l.status is "preparing" or a session-less "needs_review" left by an earlier version.
   const step=sessionlessCheckoutStep(l.status as "preparing"|"needs_review",Date.parse(l.created_at),Date.now());
   if(step==="release"){await reconcile(admin,l,"expired");continue;}
   if(step==="wait")throw closing(l);
   if(!await transfersActive(stripe,l.account_id))await recipientNotReady(admin,quote_id);
   const qualified=await admin.rpc("qualify_platform_checkout",{p_id:l.id,p_actor:user.id,p_account:l.account_id,p_fee:l.fee_bps??fee,p_origin:l.return_origin??origin});dbError(qualified.error);
   l=await read(admin,user.id,l.id,quote_id,live);if(l.fee_cents===null||!l.return_origin)throw unavailable();
   if (l.savedCustomer) {
     const customer = await stripe.customers.retrieve(l.savedCustomer.id);
     if (customer.deleted || customer.id !== l.savedCustomer.id || customer.livemode !== live ||
         customer.metadata.saved_customer_binding !== l.savedCustomer.binding_id) throw unavailable();
     l = await read(admin,user.id,l.id,quote_id,live);
     if(l.fee_cents===null||!l.return_origin)throw unavailable();
   }
   // The re-read is followed by a fresh clock check. A slow account lookup never
   // makes a stale creation key safe to reuse after the idempotency bound.
   if(l.status!=="preparing"||Date.now()-Date.parse(l.created_at)>=SESSIONLESS_REUSE_MS)throw closing(l);
   const s=checkSession(await stripe.checkout.sessions.create({mode:"payment",allowed_payment_method_types:["card"],locale:"fr",expires_at:Math.floor(Date.parse(l.created_at)/1000)+24*3600,
    ...(l.savedCustomer ? { customer: l.savedCustomer.id, saved_payment_method_options: { allow_redisplay_filters: ["always", "unspecified"] } } : {}),
    line_items:[{quantity:1,price_data:{currency:"eur",unit_amount:l.amount_cents,product_data:{name:"Intervention électrique — devis et avenants acceptés",metadata:{quote_id:l.quote_id}}}}],client_reference_id:l.quote_id,
    metadata:{quote_id:l.quote_id,platform_checkout_id:l.id},payment_intent_data:{application_fee_amount:l.fee_cents,transfer_data:{destination:l.account_id},metadata:{quote_id:l.quote_id,platform_checkout_id:l.id}},
    success_url:`${l.return_origin}/?payment=pending&intervention=${l.intervention_id}`,cancel_url:`${l.return_origin}/?payment=cancelled&intervention=${l.intervention_id}`}, {idempotencyKey:`platform-checkout:${l.id}`}),l,live);
   if(s.status!=="open"||s.payment_status!=="unpaid"){await reconcile(admin,l,"needs_review");throw conflict();}
   if(!safeCheckoutUrl(s.url))throw unavailable();
   const bound=await admin.rpc("bind_platform_checkout",{p_id:l.id,p_actor:user.id,p_session:s.id,p_amount:l.amount_cents,p_currency:l.currency,p_expires:new Date(s.expires_at*1000).toISOString()});dbError(bound.error);
   await read(admin,user.id,l.id,quote_id,live);
   return Response.json({url:s.url},{headers:PAYMENT_HEADERS});
  }
  throw conflict();
 }catch(e){const status=e instanceof ApiError?e.status:e instanceof SyntaxError?400:503;return Response.json({error:e instanceof ApiError?e.message:"Le paiement n’a pas pu être confirmé. Réessayez depuis le même dossier."},{status,headers:{...PAYMENT_HEADERS,...(status===503?{"Retry-After":"2"}:{})}});}
}

/** Whether a Checkout can be started at all on this deployment (configuration only: no secret, amount
 * or dossier is read). Lets the pay button announce the unavailability before the click. */
export async function checkoutAvailability(request:Request){
 try{
  await authenticatedClient(request);
  let available=true;
  try{stripeClient();appUrl();if(commissionBps()>=10000)available=false;}catch{available=false;}
  return Response.json({available},{headers:PAYMENT_HEADERS});
 }catch(e){const status=e instanceof ApiError?e.status:503;return Response.json({error:e instanceof ApiError?e.message:"La disponibilité du paiement n’a pas pu être vérifiée."},{status,headers:PAYMENT_HEADERS});}
}
