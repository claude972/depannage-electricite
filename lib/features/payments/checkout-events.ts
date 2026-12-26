import type Stripe from "stripe";
import { ApiError, dbError, type adminClient } from "@/lib/supabase/server";
import { uuid } from "@/lib/supabase/validation";
import { checkoutEventOutcome } from "@/lib/payment-events";
import { reconcileCheckoutLink, type CheckoutLinkStripe } from "@/lib/features/stripe-reconciliation/checkout-link";

type Admin = ReturnType<typeof adminClient>;
export type CheckoutEventOutcome = "ignored" | "foreign" | "paid" | "failed";

/** The single writer of a quote Checkout event. Called with an event whose origin is established:
 * a verified signature (webhook) or a read at the provider with the server key (operator recheck).
 * The SQL writers are exactly-once per event identifier, so a replay changes nothing. */
export async function applyCheckoutSessionEvent(
  event: { id: string; type: string; data: { object: unknown } }, adminFactory: () => Admin, stripe: CheckoutLinkStripe, live: boolean,
): Promise<CheckoutEventOutcome> {
  const session = event.data.object as Stripe.Checkout.Session;
  const outcome = checkoutEventOutcome(event.type, session);
  if (outcome === "ignore") return "ignored";
  const quoteId = session.metadata?.quote_id;
  // A payment session with no reference of this application (created elsewhere on the same
  // provider account): nothing to write. A reference that is present must still match.
  if (quoteId === undefined && session.metadata?.platform_checkout_id === undefined) return "foreign";
  if (
    !uuid.safeParse(quoteId).success ||
    session.client_reference_id !== quoteId ||
    session.currency !== "eur" ||
    !Number.isSafeInteger(session.amount_total) ||
    !session.amount_total ||
    session.amount_total < 1
  )
    throw new ApiError(400, "Les références du paiement ne correspondent pas.");
  const admin = adminFactory();
  const checkoutId = session.metadata?.platform_checkout_id;
  if (checkoutId !== undefined) {
    if (!uuid.safeParse(checkoutId).success) throw new ApiError(400, "La référence du paiement ne correspond pas.");
    const match = await admin.rpc("assert_platform_checkout_event", { p_id: checkoutId, p_quote: quoteId, p_session: session.id, p_amount: session.amount_total });
    // The provider ends a page whose address was never received here (its creation answer was lost):
    // nobody could pay on it, and the ledger is released by its own delay. Nothing to write.
    if (match.error && event.type === "checkout.session.expired") {
      const lost = await admin.from("platform_checkouts").select("quote_id,session_id").eq("id", checkoutId).maybeSingle();
      if (!lost.error && lost.data?.quote_id === quoteId && lost.data.session_id === null) return "ignored";
    }
    dbError(match.error);
  }
  const { error } = await admin.rpc(outcome === "paid" ? "confirm_stripe_payment" : "record_stripe_payment_failure", {
    p_event_id: event.id,
    p_event_type: event.type,
    p_session_id: session.id,
    p_quote_id: quoteId,
    p_amount: session.amount_total,
    p_currency: session.currency,
  });
  // Failure leaves the event unprocessed; the provider retries until the transaction commits.
  dbError(error);
  if (outcome === "paid" && checkoutId !== undefined) await reconcileCheckoutLink(admin, stripe, live, { checkoutId });
  return outcome;
}
