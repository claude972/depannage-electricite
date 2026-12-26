// Finance: Checkouts left without a provider confirmation, and the operator action that reads one
// again at the provider. The replay goes through the same writer as the webhook, with the provider's
// own event identifier, so a late webhook delivery of the same event changes nothing.
import { env } from "node:process";
import { z } from "zod";
import { authenticatedClient, adminClient, ApiError, assertOrigin, dbError } from "@/lib/supabase/server";
import { stripeClient } from "@/lib/supabase/stripe";
import { uuid } from "@/lib/supabase/validation";
import { platformMfaRefusal, platformWriteError } from "@/lib/features/platform-operations/mfa";
import { applyCheckoutSessionEvent } from "./checkout-events";

const HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const waiting = z.array(z.object({
  id: uuid, intervention_id: uuid, status: z.enum(["open", "awaiting_bank"]), amount_cents: z.number().int().positive(),
  currency: z.literal("eur"), created_at: z.string(), expires_at: z.string().nullable(),
}).strict()).max(100);
const ledger = z.object({
  id: uuid, quote_id: uuid, actor_id: uuid, session_id: z.string().regex(/^cs_[A-Za-z0-9_]{1,240}$/),
  amount_cents: z.number().int().positive(), currency: z.literal("eur"), status: z.enum(["open", "awaiting_bank"]), created_at: z.string(),
}).strict();
const unavailable = () => new ApiError(503, "Le paiement n’a pas pu être relu chez Stripe. Réessayez.");
export const RECHECK_MESSAGES = {
  paid: "Stripe confirme le paiement : le dossier est maintenant réglé.",
  expired: "Stripe indique que la page de paiement a expiré sans paiement : le client peut recommencer.",
  open: "Le client n’a pas encore payé : la page de paiement est toujours ouverte chez Stripe. Rien n’a été modifié.",
  awaiting_bank: "Le paiement est en attente de la banque chez Stripe. Rien d’autre à faire pour l’instant.",
} as const;
function failure(error: unknown) {
  const status = error instanceof ApiError ? error.status : 503;
  return Response.json(platformMfaRefusal(error) ?? { error: error instanceof ApiError ? error.message : "Le paiement n’a pas pu être relu. Réessayez." }, { status, headers: { ...HEADERS, ...(status === 503 ? { "Retry-After": "2" } : {}) } });
}

/** GET — Checkouts open or awaiting the bank for more than 30 minutes (finance_read). */
export async function waitingCheckouts(request: Request) {
  try {
    const { db } = await authenticatedClient(request);
    const r = await db.rpc("finance_waiting_checkouts");
    dbError(r.error);
    const rows = waiting.safeParse(r.data);
    if (!rows.success) throw unavailable();
    return Response.json({ checkouts: rows.data }, { headers: HEADERS });
  } catch (error) { return failure(error); }
}

/** POST — read one Checkout again at the provider (finance_write + second factor). */
export async function recheckCheckout(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertOrigin(request);
    const { db } = await authenticatedClient(request);
    const { id } = await context.params;
    if (!uuid.safeParse(id).success) throw new ApiError(404, "Paiement introuvable.");
    const stripe = stripeClient();
    const live = /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY ?? "");
    const authorized = await db.rpc("authorize_checkout_recheck", { p_id: id.toLowerCase() });
    if (authorized.error?.code === "P0001" && authorized.error.message === "Checkout is not waiting")
      throw new ApiError(409, "Ce paiement n’est plus en attente : actualisez la liste.");
    platformWriteError(authorized.error);
    const parsed = ledger.safeParse(authorized.data);
    if (!parsed.success) throw unavailable();
    const l = parsed.data, admin = adminClient();
    const s = await stripe.checkout.sessions.retrieve(l.session_id);
    if (!s || s.object !== "checkout.session" || s.id !== l.session_id || s.mode !== "payment" || s.livemode !== live
      || s.client_reference_id !== l.quote_id || s.metadata?.quote_id !== l.quote_id || s.metadata?.platform_checkout_id !== l.id
      || s.currency !== l.currency || s.amount_total !== l.amount_cents || !Number.isSafeInteger(s.created))
      throw new ApiError(409, "La page de paiement lue chez Stripe ne correspond pas à ce dossier. Rien n’a été modifié ; contactez le développeur.");
    const reconcile = async (state: "expired" | "awaiting_bank") => {
      const r = await admin.rpc("reconcile_platform_checkout", { p_id: l.id, p_actor: l.actor_id, p_session: l.session_id, p_state: state });
      dbError(r.error);
    };
    let outcome: keyof typeof RECHECK_MESSAGES;
    if (s.status === "open" && s.payment_status === "unpaid") outcome = "open";
    else if (s.status === "expired" && s.payment_status === "unpaid") { await reconcile("expired"); outcome = "expired"; }
    else if (s.status === "complete" && s.payment_status === "unpaid") { await reconcile("awaiting_bank"); outcome = "awaiting_bank"; }
    else if (s.status === "complete" && s.payment_status === "paid") {
      // The provider's own event is replayed: its identifier makes the write exactly-once.
      let found: { id: string; type: string; data: { object: unknown } } | null = null, scanned = 0;
      for await (const event of stripe.events.list({ types: ["checkout.session.completed", "checkout.session.async_payment_succeeded"], created: { gte: s.created }, limit: 100 })) {
        const object = event.data.object as { id?: unknown; payment_status?: unknown };
        if (object.id === l.session_id && object.payment_status === "paid" && event.livemode === live) { found = event; break; }
        if (++scanned >= 1000) break;
      }
      if (!found) throw new ApiError(409, "Stripe confirme le paiement, mais sa confirmation n’est plus disponible à la relecture. Dans Stripe, ouvrez l’événement « checkout.session.completed » de ce paiement et renvoyez-le. Rien n’a été modifié ici.");
      try {
        if (await applyCheckoutSessionEvent(found, () => admin, stripe, live) !== "paid") throw unavailable();
      } catch (error) {
        // The payment is written before its transfer and commission are attached. When only that second
        // step failed, the dossier IS settled: say so (Finance can attach the payment again).
        const after = await admin.from("platform_checkouts").select("status").eq("id", l.id).maybeSingle();
        if (after.error || after.data?.status !== "paid") throw error;
        console.warn("Checkout rechecked: paid, provider link still to complete", { checkout: l.id });
      }
      outcome = "paid";
    } else throw unavailable();
    return Response.json({ outcome, message: RECHECK_MESSAGES[outcome] }, { headers: HEADERS });
  } catch (error) { return failure(error); }
}
