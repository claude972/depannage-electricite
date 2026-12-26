import { reconcileFinancialCheckoutEvent } from "@/lib/features/stripe-reconciliation/checkout-link";
import { applyCheckoutSessionEvent } from "@/lib/features/payments/checkout-events";
import {financialEventType,dispatchFinancialEvent} from "@/lib/features/stripe-reconciliation/webhook";
import Stripe from "stripe";
import { dispatchRefundEvent } from "@/lib/features/refund-execution/server";
import { env } from "node:process";
import { adminClient, ApiError } from "@/lib/supabase/server";
import { stripeClient } from "@/lib/supabase/stripe";
import { isBookingHoldSession } from "@/lib/payment-events";
import { confirmHoldFromProvider } from "@/lib/features/guest/card-hold";
import { boundedText } from "@/lib/shared/bounded-text";
import { PAYMENT_HEADERS } from "@/lib/features/payments/checkout";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    const connected = new URL(request.url).searchParams.get("source") === "connect";
    const secret = connected ? env.STRIPE_CONNECT_WEBHOOK_SECRET : env.STRIPE_WEBHOOK_SECRET;
    if (!secret || (connected && secret === env.STRIPE_WEBHOOK_SECRET))
      throw new ApiError(503, "Le webhook de paiement n’est pas configuré.");
    const stripe = stripeClient();
    const signature = request.headers.get("stripe-signature");
    if (!signature) throw new ApiError(400, "Signature de paiement absente.");
    const body = await boundedText(request, 1048576);
    if (body === null)
      throw new ApiError(413, "Événement trop volumineux.");
    let event: Stripe.Event;
    // Raw body is essential: https://docs.stripe.com/webhooks/signature
    try {
      event = stripe.webhooks.constructEvent(body, signature, secret);
    } catch {
      throw new ApiError(400, "Signature de paiement invalide.");
    }
    const live = /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY ?? "");
    const financial = financialEventType(event.type);
    const validContext = connected
      ? /^acct_[A-Za-z0-9]{1,200}$/.test(event.account ?? "")
        && (event.context == null || event.context === event.account)
        && financial
      : event.account == null && event.context == null;
    if (event.livemode !== live || !validContext)
      throw new ApiError(400, "Contexte du paiement invalide.");
    if (!connected && ["checkout.session.completed","mandate.updated","payment_intent.succeeded","payment_intent.payment_failed","payment_intent.canceled","charge.refunded","charge.dispute.created","charge.dispute.updated","charge.dispute.closed","charge.dispute.funds_withdrawn","charge.dispute.funds_reinstated"].includes(event.type)) {
      const o=event.data.object as unknown as { metadata?:Record<string,string>;payment_intent?:unknown };
      if (event.type==="mandate.updated" || o.metadata?.dd_setup || o.metadata?.dd_attempt || (o.payment_intent && event.type.startsWith("charge."))) {
        const { debitEvent }=await import("@/lib/features/artisan-dues/collection");
        if(await debitEvent(event))return Response.json({received:true},{headers:PAYMENT_HEADERS});
      }
    }
    if (financial) {
      const admin = adminClient();
      await dispatchFinancialEvent(event,body,admin,live);
      // Run even when ingestion has deduplicated transport: an earlier link step may have failed.
      await reconcileFinancialCheckoutEvent(event,admin,stripe,live);
      return Response.json({received:true},{headers:PAYMENT_HEADERS});
    }
    if(["refund.created","refund.updated","refund.failed"].includes(event.type)){
      await dispatchRefundEvent(event,stripe,adminClient(),live);
      return Response.json({received:true},{headers:PAYMENT_HEADERS});
    }
    // Other event families are acknowledged as transport only; no finance mutation is claimed.
    const session = event.data.object as Stripe.Checkout.Session;
    // Signed booking-hold events have no quote_id and never enter the legacy payment writer.
    // A completed hold page confirms the booking (the authorization is read again at the provider);
    // it never captures, transfers or declares a payment. Other hold events are transport only.
    if (isBookingHoldSession(session)) {
      if (event.type === "checkout.session.completed")
        await confirmHoldFromProvider(session.metadata!.booking_actor, session.metadata!.booking_request);
      return Response.json({ received: true }, { headers: PAYMENT_HEADERS });
    }
    await applyCheckoutSessionEvent(event, adminClient, stripe, live);
    return Response.json({ received: true }, { headers: PAYMENT_HEADERS });
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 503;
    return Response.json({ error: error instanceof ApiError ? error.message : "Le paiement doit être vérifié. Réessayez." }, { status, headers: { ...PAYMENT_HEADERS, ...(status === 503 ? { "Retry-After": "2" } : {}) } });
  }
}
