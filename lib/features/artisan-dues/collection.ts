import { adminClient, ApiError, dbError } from "@/lib/supabase/server";
import { stripeClient, appUrl } from "@/lib/supabase/stripe";
import { stripePaymentMode } from "../payments/configuration";
import { debitStatus, matchesIntent, reference, type Attempt } from "./debit";
import { syncArtisanStripeFees, verifyArtisanStripeFee } from "./stripe-fees";
import type Stripe from "stripe";

export function mode(newPayment = false) {
  const m = stripePaymentMode(process.env);
  if (!m || !process.env.STRIPE_WEBHOOK_SECRET || (newPayment && Number(process.env.PLATFORM_FEE_BPS) !== 1500))
    throw new ApiError(503, "Les prélèvements Stripe ne sont pas encore configurés. Aucun nouveau débit lancé.");
  return m === "live";
}
const blocked = () => new ApiError(409, "Ce prélèvement doit être vérifié avant de continuer.");
const now = () => new Date().toISOString();
export function sepaFee(): number | null {
  const value = process.env.ARTISAN_SEPA_FEE_CENTS;
  if (!value && stripePaymentMode(process.env) === "test") return 0;
  return value && /^\d{1,4}$/.test(value) ? Number(value) : null;
}
type MandateRow = {
  id: string;
  sepa_fee_cents: number;
  artisan_id: string;
  live: boolean;
  customer_id: string | null;
  session_id: string | null;
  method_id: string | null;
  mandate_id: string | null;
  created_at: string;
  accepted_at: string | null;
  inactive_at: string | null;
};
export async function activeMandate(artisan: string, live: boolean): Promise<MandateRow | null> {
  const { data, error } = await adminClient()
    .from("artisan_mandates")
    .select("*")
    .eq("artisan_id", artisan)
    .eq("live", live)
    .not("accepted_at", "is", null)
    .is("inactive_at", null)
    .maybeSingle();
  dbError(error);
  return data;
}
async function deactivate(id: string) {
  const { error } = await adminClient()
    .from("artisan_mandates")
    .update({ inactive_at: now() })
    .eq("id", id)
    .is("inactive_at", null);
  dbError(error);
}
async function providerMandate(id: string, method: string, live: boolean) {
  const m = await stripeClient().mandates.retrieve(id);
  if (
    m.id !== id ||
    m.livemode !== live ||
    reference(m.payment_method) !== method ||
    m.type !== "multi_use" ||
    m.payment_method_details.type !== "sepa_debit"
  )
    throw blocked();
  return m.status;
}
export async function setup(artisan: string, email: string, acceptedFee = 0) {
  const fee = sepaFee();
  if (fee === null || fee !== acceptedFee)
    throw new ApiError(409, "Les frais du mandat doivent être vérifiés. Actualisez le tarif avant de continuer.");
  const live = mode(true),
    stripe = stripeClient(),
    db = adminClient();
  if (await activeMandate(artisan, live)) throw new ApiError(409, "Le mandat est déjà actif.");
  const current = await db
    .from("artisan_mandates")
    .select("*")
    .eq("artisan_id", artisan)
    .eq("live", live)
    .is("accepted_at", null)
    .is("inactive_at", null)
    .maybeSingle();
  dbError(current.error);
  let row: MandateRow = current.data;
  if (!row) {
    const created = await db
      .from("artisan_mandates")
      .insert({ artisan_id: artisan, live, sepa_fee_cents: fee })
      .select("*")
      .single();
    dbError(created.error);
    row = created.data;
  }
  if (row.sepa_fee_cents !== fee) {
    await deactivate(row.id);
    throw blocked();
  }
  if (row.session_id) {
    const session = await stripe.checkout.sessions.retrieve(row.session_id);
    if (session.status === "open" && session.url) return { url: session.url };
    await syncSetup(row);
    throw new ApiError(409, "La demande de mandat a été actualisée. Rechargez la page.");
  }
  const customer =
    row.customer_id ||
    (
      await stripe.customers.create(
        { email, metadata: { dd_artisan: artisan } },
        { idempotencyKey: "dd-customer-" + row.id },
      )
    ).id;
  const stored = await db
    .from("artisan_mandates")
    .update({ customer_id: customer })
    .eq("id", row.id)
    .is("inactive_at", null)
    .select("id")
    .single();
  dbError(stored.error);
  const origin = appUrl();
  const session = await stripe.checkout.sessions.create(
    {
      mode: "setup",
      customer,
      currency: "eur",
      allowed_payment_method_types: ["sepa_debit"],
      client_reference_id: row.id,
      metadata: { dd_setup: row.id },
      setup_intent_data: { metadata: { dd_setup: row.id } },
      custom_text: {
        submit: {
          message:
            "J’autorise DomDépannage à prélever 15 % des règlements en espèces confirmés ou validés et les frais réels Stripe des paiements par carte. Les frais fixes par prélèvement sont de " +
            (fee / 100).toFixed(2).replace(".", ",") +
            " €. Les montants figurent dans mon espace artisan.",
        },
      },
      success_url: origin + "/#profile",
      cancel_url: origin + "/#profile",
    },
    { idempotencyKey: "dd-setup-" + row.id },
  );
  if (
    !session.url ||
    session.livemode !== live ||
    reference(session.customer) !== customer ||
    new URL(session.url).origin !== "https://checkout.stripe.com"
  )
    throw blocked();
  const updated = await db
    .from("artisan_mandates")
    .update({ session_id: session.id })
    .eq("id", row.id)
    .is("inactive_at", null)
    .select("id")
    .single();
  dbError(updated.error);
  return { url: session.url };
}
async function syncSetup(row: MandateRow) {
  if (!row.session_id || row.live !== mode() || row.inactive_at || row.accepted_at) return;
  const stripe = stripeClient(),
    s = await stripe.checkout.sessions.retrieve(row.session_id);
  if (
    s.mode !== "setup" ||
    s.livemode !== row.live ||
    s.client_reference_id !== row.id ||
    s.metadata?.dd_setup !== row.id ||
    reference(s.customer) !== row.customer_id
  )
    throw blocked();
  if (s.status === "expired") return deactivate(row.id);
  const sid = reference(s.setup_intent);
  if (s.status !== "complete" || !sid) return;
  const si = await stripe.setupIntents.retrieve(sid);
  if (si.status !== "succeeded") return;
  const method = reference(si.payment_method),
    mandate = reference(si.mandate);
  if (
    !mandate ||
    !method ||
    si.livemode !== row.live ||
    si.metadata?.dd_setup !== row.id ||
    reference(si.customer) !== row.customer_id ||
    si.usage !== "off_session"
  )
    throw blocked();
  const status = await providerMandate(mandate, method, row.live);
  if (status === "inactive") return deactivate(row.id);
  if (status !== "active") return;
  const { error } = await adminClient()
    .from("artisan_mandates")
    .update({ method_id: method, mandate_id: mandate, accepted_at: now() })
    .eq("id", row.id)
    .is("accepted_at", null)
    .is("inactive_at", null);
  dbError(error);
}

async function settle(a: Attempt, pi: Stripe.PaymentIntent) {
  if (!matchesIntent(pi, a)) throw blocked();
  const status = debitStatus(pi);
  const ch = pi.latest_charge;
  if (status === "paid" && (typeof ch !== "object" || ch?.payment_method_details?.sepa_debit?.mandate !== a.mandate_id))
    throw blocked();
  const { error } = await adminClient().rpc("record_artisan_debit", {
    p_attempt: a.id,
    p_intent: pi.id,
    p_state: status,
  });
  dbError(error);
}
async function refresh(a: Attempt) {
  if (!a.intent_id || a.live !== mode()) throw blocked();
  const pi = await stripeClient().paymentIntents.retrieve(a.intent_id, { expand: ["latest_charge"] });
  // A failed PI can lose its payment_method. Bind failure to the original intent and customer only.
  if (
    !pi.payment_method &&
    (pi.status === "requires_payment_method" || pi.status === "canceled") &&
    a.intent_id === pi.id
  ) {
    return settle(a, { ...pi, payment_method: a.method_id });
  }
  return settle(a, pi);
}
export async function collect(id: string, actor: string | null, retry: boolean) {
  const live = mode(),
    db = adminClient(),
    stripe = stripeClient();
  const { data: d, error } = await db.from("artisan_dues").select("*").eq("id", id).eq("live", live).maybeSingle();
  dbError(error);
  if (!d || (actor && d.artisan_id !== actor)) throw new ApiError(404, "Montant introuvable.");
  if (d.status === "paid") return;
  if (d.status !== "processing") mode(true);
  if (d.status !== "processing" && d.status !== "due" && !(retry && d.status === "failed")) throw blocked();
  if (d.kind === "stripe_fee" && d.status !== "processing" && !(await verifyArtisanStripeFee(d.payment_id)))
    throw blocked();
  const r = await db.rpc("reserve_artisan_debit", { p_due: id, p_live: live, p_retry: retry });
  dbError(r.error);
  const a: Attempt & { authorization_id: string; sepa_fee_cents: number } = r.data;
  if (
    !a ||
    a.due_id !== id ||
    a.amount_cents !== d.amount_cents + a.sepa_fee_cents ||
    a.sepa_fee_cents > d.sepa_fee_cents ||
    a.live !== live
  )
    throw blocked();
  // Create unconfirmed. Even after Stripe expires an idempotency key, only the one
  // intent atomically bound in Postgres may be confirmed.
  if (!a.intent_id) {
    let pi: Stripe.PaymentIntent;
    try {
      pi = await stripe.paymentIntents.create(
        {
          amount: a.amount_cents,
          currency: "eur",
          customer: a.customer_id,
          payment_method: a.method_id,
          allowed_payment_method_types: ["sepa_debit"],
          confirm: false,
          metadata: { dd_attempt: a.id, dd_due: id },
          description:
            d.kind === "cash_commission" ? "Commission espèces DomDépannage" : "Frais de traitement carte DomDépannage",
        },
        { idempotencyKey: "dd-create-" + a.id },
      );
    } catch (error) {
      // A transport failure leaves the same idempotent attempt available to the worker.
      if (
        error &&
        typeof error === "object" &&
        "type" in error &&
        error.type === "StripeInvalidRequestError" &&
        "statusCode" in error &&
        error.statusCode === 400 &&
        !("payment_intent" in error && error.payment_intent)
      ) {
        const failure = await db.rpc("fail_unbound_artisan_debit", { p_attempt: a.id });
        dbError(failure.error);
      }
      throw error;
    }
    if (!matchesIntent(pi, a) || pi.status !== "requires_confirmation") throw blocked();
    const bound = await db
      .from("artisan_debit_attempts")
      .update({ intent_id: pi.id })
      .eq("id", a.id)
      .is("intent_id", null)
      .eq("status", "processing")
      .select("id")
      .maybeSingle();
    dbError(bound.error);
    if (!bound.data) return;
    a.intent_id = pi.id;
  }
  const current = await stripe.paymentIntents.retrieve(a.intent_id, { expand: ["latest_charge"] });
  if (current.status !== "requires_confirmation") return refresh(a);
  if (!matchesIntent(current, a)) throw blocked();
  const m = await activeMandate(d.artisan_id, live);
  if (m?.id !== a.authorization_id || (await providerMandate(a.mandate_id, a.method_id, live)) !== "active") {
    await deactivate(a.authorization_id);
    await stripe.paymentIntents.cancel(a.intent_id);
    return refresh(a);
  }
  if (d.kind === "stripe_fee" && !(await verifyArtisanStripeFee(d.payment_id))) {
    const check = await db.rpc("artisan_stripe_fee_collectible", { p_payment: d.payment_id, p_live: live });
    dbError(check.error);
    if (check.data === false) {
      const cancelled = await stripe.paymentIntents.cancel(a.intent_id);
      if (cancelled.status !== "canceled") throw blocked();
      const frozen = await db.rpc("record_artisan_debit", {
        p_attempt: a.id,
        p_intent: a.intent_id,
        p_state: "disputed",
      });
      dbError(frozen.error);
      return;
    }
    throw blocked();
  }
  try {
    await stripe.paymentIntents.confirm(
      a.intent_id,
      { off_session: true, mandate: a.mandate_id },
      { idempotencyKey: "dd-confirm-" + a.id },
    );
  } catch {
    // Network loss is not evidence that the bank rejected the debit.
    await refresh(a);
    throw blocked();
  }
  return refresh(a);
}

export async function debitEvent(event: Stripe.Event) {
  const db = adminClient(),
    obj = event.data.object as unknown as { id: string; payment_intent?: unknown; metadata?: Record<string, string> };
  if (event.type === "mandate.updated") {
    const row = await db
      .from("artisan_mandates")
      .select("*")
      .eq("mandate_id", obj.id)
      .eq("live", event.livemode)
      .is("inactive_at", null)
      .maybeSingle();
    dbError(row.error);
    if (row.data && (await providerMandate(obj.id, row.data.method_id, event.livemode)) === "inactive")
      await deactivate(row.data.id);
    return true;
  }
  if (event.type === "checkout.session.completed" && obj.metadata?.dd_setup) {
    const row = await db
      .from("artisan_mandates")
      .select("*")
      .eq("session_id", obj.id)
      .eq("live", event.livemode)
      .maybeSingle();
    dbError(row.error);
    if (!row.data) throw blocked();
    await syncSetup(row.data);
    return true;
  }
  const intent = event.type.startsWith("payment_intent.") ? obj.id : reference(obj.payment_intent);
  if (!intent) return false;
  const a = await db
    .from("artisan_debit_attempts")
    .select("*")
    .eq("intent_id", intent)
    .eq("live", event.livemode)
    .maybeSingle();
  dbError(a.error);
  if (!a.data) return false;
  await refresh(a.data);
  return true;
}
export async function runCollections() {
  const live = mode(),
    db = adminClient();
  let errors = 0;
  const fees = await syncArtisanStripeFees().catch(() => {
    errors++;
    return null;
  });
  const setups = await db
    .from("artisan_mandates")
    .select("*")
    .eq("live", live)
    .is("accepted_at", null)
    .is("inactive_at", null)
    .not("session_id", "is", null)
    .order("checked_at", { nullsFirst: true })
    .limit(25);
  dbError(setups.error);
  for (const row of setups.data ?? []) {
    try {
      const touched = await db.from("artisan_mandates").update({ checked_at: now() }).eq("id", row.id);
      dbError(touched.error);
      await syncSetup(row);
    } catch {
      errors++;
    }
  }
  const dues = await db
    .from("artisan_dues")
    .select("id")
    .eq("live", live)
    .in("status", ["due", "processing"])
    .order("next_check_at")
    .limit(25);
  dbError(dues.error);
  for (const d of dues.data ?? []) {
    const touch = await db.from("artisan_dues").update({ next_check_at: now() }).eq("id", d.id);
    dbError(touch.error);
    try {
      await collect(d.id, null, false);
    } catch {
      errors++;
    }
  }
  return { fees, errors, checked: dues.data?.length ?? 0 };
}
