// Server-only reconciliation. The original customer payment, quote, application fee
// and transfer are read-only. Only the authenticated service can record a new due.
import { z } from "zod";
import { PLATFORM_COMMISSION_BPS } from "@/shared/commercial-facts";
import { adminClient } from "@/lib/supabase/server";
import { stripeClient } from "@/lib/supabase/stripe";
import { stripePaymentMode } from "../payments/configuration";

const stripeId = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[A-Za-z0-9_]{1,240}$`));
const cents = z.number().int().min(0).max(2147483647);
const sourceSchema = z.object({
  payment_id: z.uuid(), ledger_id: z.uuid(), quote_id: z.uuid(), intervention_id: z.uuid(),
  artisan_id: z.uuid(), session_id: stripeId("cs"), amount_cents: cents.positive(),
  commission_cents: cents, account_id: stripeId("acct"), live: z.boolean(),
  hold: z.object({
    request_id: z.uuid(), actor_id: z.uuid(), authorized_max: cents.positive(),
    intent_id: stripeId("pi"), charge_id: stripeId("ch"), transfer_id: stripeId("tr"),
  }).strict().nullable(),
}).strict();
type Source = z.infer<typeof sourceSchema>;
const idOf = (value: string | { id: string } | null | undefined) => typeof value === "string" ? value : value?.id;
function requireProof(condition: unknown): asserts condition {
  if (!condition) throw new Error("Preuve des frais Stripe indisponible.");
}

async function readProof(stripe: ReturnType<typeof stripeClient>, s: Source, live: boolean) {
  requireProof(s.live === live && s.commission_cents === Math.round(s.amount_cents * PLATFORM_COMMISSION_BPS / 10000));
  const h = s.hold;
  const gross = h?.authorized_max ?? s.amount_cents;
  const tags = (m: Record<string, string> | null) => h
    ? m?.booking_method === "card_hold" && m.booking_actor === h.actor_id && m.booking_request === h.request_id
    : m?.quote_id === s.quote_id && m.platform_checkout_id === s.ledger_id;
  const session = await stripe.checkout.sessions.retrieve(s.session_id, {
    expand: ["payment_intent.latest_charge.balance_transaction"],
  });
  requireProof(session.id === s.session_id && session.object === "checkout.session" && session.livemode === live
    && session.mode === "payment" && session.status === "complete" && session.payment_status === "paid"
    && session.client_reference_id === (h?.request_id ?? s.quote_id) && tags(session.metadata)
    && session.amount_total === gross && session.currency === "eur");
  const pi = session.payment_intent;
  requireProof(pi && typeof pi !== "string" && pi.object === "payment_intent" && pi.livemode === live
    && pi.status === "succeeded" && pi.currency === "eur" && pi.amount_received === s.amount_cents
    && (pi.amount === gross || pi.amount === s.amount_cents) && pi.amount_capturable === 0 && tags(pi.metadata));
  const intent = stripeId("pi").parse(pi.id);
  const c = pi.latest_charge;
  requireProof(c && typeof c !== "string" && c.object === "charge" && c.livemode === live
    && c.status === "succeeded" && c.paid === true && c.captured === true && c.currency === "eur"
    && c.amount === gross && c.amount_captured === s.amount_cents && idOf(c.payment_intent) === intent
    && c.amount_refunded === 0 && c.refunded === false && c.disputed === false && c.payment_method_details?.type === "card");
  const charge = stripeId("ch").parse(c.id);
  if (h) {
    requireProof(intent === h.intent_id && charge === h.charge_id && tags(c.metadata)
      && pi.capture_method === "manual" && pi.on_behalf_of === null
      && pi.transfer_data === null && c.transfer_data === null
      && pi.application_fee_amount === null && c.application_fee_amount === null);
  } else {
    requireProof(idOf(pi.transfer_data?.destination) === s.account_id && idOf(c.transfer_data?.destination) === s.account_id
      && (pi.application_fee_amount ?? 0) === s.commission_cents && (c.application_fee_amount ?? 0) === s.commission_cents);
  }

  // With asynchronous capture this can be null for several minutes. Never substitute a rate.
  const tx = c.balance_transaction;
  requireProof(tx && typeof tx !== "string" && tx.object === "balance_transaction" && tx.type === "charge"
    && idOf(tx.source) === charge && tx.currency === "eur" && tx.amount === s.amount_cents
    && cents.safeParse(tx.fee).success && tx.fee < tx.amount && tx.net === tx.amount - tx.fee);
  const transaction = stripeId("txn").parse(tx.id);
  let fee = 0, total = 0;
  for (const detail of tx.fee_details) {
    requireProof(detail.currency === "eur" && cents.safeParse(detail.amount).success);
    total += detail.amount;
    if (detail.type === "stripe_fee" && detail.application === null) fee += detail.amount;
  }
  requireProof(total === tx.fee && (fee > 0 || tx.fee === 0));

  const transferId = stripeId("tr").parse(h?.transfer_id ?? idOf(c.transfer));
  const [transfer, account] = await Promise.all([
    stripe.transfers.retrieve(transferId), stripe.v2.core.accounts.retrieve(s.account_id),
  ]);
  requireProof(account.id === s.account_id && account.livemode === live && account.metadata?.artisan_id === s.artisan_id);
  requireProof(transfer.id === transferId && transfer.object === "transfer" && transfer.livemode === live
    && transfer.amount === (h ? s.amount_cents - s.commission_cents : s.amount_cents)
    && transfer.currency === "eur" && idOf(transfer.destination) === s.account_id && idOf(transfer.source_transaction) === charge
    && transfer.reversed === false && transfer.amount_reversed === 0);
  if (h) requireProof(transfer.metadata?.settlement_id === s.ledger_id && transfer.metadata.actor_id === h.actor_id
    && transfer.transfer_group === `guest-settlement:${s.ledger_id}`);
  return { intent, charge, transaction, fee };
}

export async function syncArtisanStripeFees() {
  const result = { checked: 0, recorded: 0, deferred: 0 };
  const mode = stripePaymentMode(process.env);
  if (!mode) return result;
  const live = mode === "live", db = adminClient(), stripe = stripeClient();
  const batch = await db.rpc("claim_artisan_stripe_fees", { p_live: live });
  requireProof(!batch.error && Array.isArray(batch.data) && batch.data.length <= 10);
  for (const row of batch.data) {
    result.checked++;
    try {
      const source = sourceSchema.parse(row);
      const proof = await readProof(stripe, source, live);
      const saved = await db.rpc("record_artisan_stripe_fee", {
        p_source: source, p_intent: proof.intent, p_charge: proof.charge,
        p_transaction: proof.transaction, p_fee: proof.fee,
      });
      requireProof(!saved.error && typeof saved.data === "boolean");
      if (saved.data) result.recorded++;
    } catch {
      result.deferred++;
    }
  }
  return result;
}

/** Immediately before claiming a new debit, check the exact proof and any subsequent
 * refunds, reversals or disputes. Missing, stale or inaccessible evidence never authorizes it. */
export async function verifyArtisanStripeFee(paymentId: string): Promise<boolean> {
  const mode = stripePaymentMode(process.env);
  if (!mode || !z.uuid().safeParse(paymentId).success) return false;
  try {
    const live = mode === "live";
    const { data, error } = await adminClient().rpc("artisan_stripe_fee_proof", { p_payment: paymentId, p_live: live });
    if (error || !data) return false;
    const source = sourceSchema.parse(data.source);
    if (source.payment_id !== paymentId) return false;
    const proof = await readProof(stripeClient(), source, live);
    return proof.fee > 0 && proof.fee === data.fee && proof.transaction === data.transaction
      && proof.intent === data.intent && proof.charge === data.charge;
  } catch {
    return false;
  }
}
