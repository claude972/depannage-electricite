import { env } from "node:process";
import type Stripe from "stripe";
import { ApiError, adminClient, dbError } from "@/lib/supabase/server";
import { stripeClient } from "@/lib/supabase/stripe";
import { cardHoldConfigured } from "./payment-options";
import { paymentOrigin, stripePaymentMode } from "../payments/configuration";

type Booking = { actor_id: string; request_id: string; method: string; expected_max_cents: number; status: string; intervention_id: string | null; stripe_session_id: string | null; stripe_payment_intent_id: string | null; created_at: string };
const unavailable = () => new ApiError(503, "L’empreinte bancaire est momentanément indisponible. Aucun paiement n’est confirmé.");
const conflict = () => new ApiError(409, "Cette empreinte ne permet pas de confirmer la demande. Réessayez après annulation.");
const sessionId = /^cs_(?:test_|live_)?[A-Za-z0-9]{1,200}$/;
const intentId = /^pi_[A-Za-z0-9]{1,200}$/;
/** Existing sessions can be checked or released even when new authorizations are disabled. */
export function cardHoldContext(operation: "existing" | "create" = "existing") {
  const mode = stripePaymentMode(env);
  if (!mode || (operation === "create" && !cardHoldConfigured(env))) throw unavailable();
  return { stripe: stripeClient(), origin: paymentOrigin(env.NEXT_PUBLIC_APP_URL), live: mode === "live" };
}
type Context = ReturnType<typeof cardHoldContext>;
async function booking(actor: string, request: string) {
  const admin = adminClient();
  const r = await admin.from("phone_booking_requests").select("actor_id,request_id,method,expected_max_cents,status,intervention_id,stripe_session_id,stripe_payment_intent_id,created_at").eq("actor_id", actor).eq("request_id", request).maybeSingle();
  dbError(r.error);
  if (!r.data) throw new ApiError(404, "Cette réservation est introuvable.");
  const b = r.data as Booking;
  if (b.method !== "card_hold" || b.actor_id !== actor || b.request_id !== request || !Number.isSafeInteger(b.expected_max_cents) || b.expected_max_cents <= 0 || !["prepared", "checkout_open", "authorized", "confirmed", "cancelling", "cancelled"].includes(b.status) || !Number.isFinite(Date.parse(b.created_at)) || (b.stripe_session_id !== null && !sessionId.test(b.stripe_session_id)) || (b.stripe_payment_intent_id !== null && !intentId.test(b.stripe_payment_intent_id))) throw unavailable();
  return { admin, b };
}
function metadata(value: Stripe.Metadata | null, b: Booking) {
  return value?.booking_actor === b.actor_id && value?.booking_request === b.request_id && value?.booking_method === "card_hold";
}
function sessionProof(s: Stripe.Checkout.Session, b: Booking, context: Context) {
  if (!s || !sessionId.test(s.id) || (b.stripe_session_id !== null && s.id !== b.stripe_session_id) || s.mode !== "payment" || s.livemode !== context.live || s.client_reference_id !== b.request_id || !metadata(s.metadata, b) || s.currency !== "eur" || s.amount_total !== b.expected_max_cents || !["open", "complete", "expired"].includes(s.status ?? "")) throw unavailable();
  return s;
}
function piReference(s: Stripe.Checkout.Session) {
  if (s.payment_intent === null) return null;
  const id = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id;
  if (typeof id !== "string" || !intentId.test(id)) throw unavailable();
  return id;
}
async function intentProof(s: Stripe.Checkout.Session, b: Booking, context: Context) {
  const id = piReference(s);
  if (b.stripe_payment_intent_id !== null && b.stripe_payment_intent_id !== id) throw unavailable();
  if (!id) return null;
  // Always retrieve the current object server-side, never trust URL parameters or a browser payload.
  const pi = await context.stripe.paymentIntents.retrieve(id);
  if (pi.id !== id || pi.livemode !== context.live || !metadata(pi.metadata, b) || pi.capture_method !== "manual" || pi.currency !== "eur" || pi.amount !== b.expected_max_cents || pi.amount_received !== 0) throw unavailable();
  return pi;
}
async function record(admin: ReturnType<typeof adminClient>, b: Booking, session: Stripe.Checkout.Session, pi: Stripe.PaymentIntent | null, action: "session" | "authorize" | "release", state: string | null = null) {
  const r = await admin.rpc("record_phone_booking_provider", { p_actor: b.actor_id, p_request_id: b.request_id, p_session_id: session.id, p_intent_id: pi?.id ?? piReference(session), p_action: action, p_amount: action === "authorize" ? pi?.amount : null, p_currency: action === "authorize" ? pi?.currency : null, p_state: state });
  dbError(r.error);
}
async function ensureSession(b: Booking, context: Context) {
  if (b.stripe_session_id) return sessionProof(await context.stripe.checkout.sessions.retrieve(b.stripe_session_id), b, context);
  if (!context.origin) throw unavailable();
  // Stripe idempotency records may expire after 24h. Never create an ambiguous replacement then.
  if (Date.now() - Date.parse(b.created_at) > 23 * 3600000 || Date.parse(b.created_at) > Date.now() + 30000) throw unavailable();
  const tags = { booking_actor: b.actor_id, booking_request: b.request_id, booking_method: "card_hold" };
  const s = await context.stripe.checkout.sessions.create({ mode: "payment", allowed_payment_method_types: ["card"], client_reference_id: b.request_id, metadata: tags, payment_intent_data: { capture_method: "manual", metadata: tags }, line_items: [{ quantity: 1, price_data: { currency: "eur", unit_amount: b.expected_max_cents, product_data: { name: "Empreinte bancaire — dépannage électrique" } } }], success_url: `${context.origin}/?booking_request_id=${b.request_id}&booking_return=success`, cancel_url: `${context.origin}/?booking_request_id=${b.request_id}&booking_return=cancel` }, { idempotencyKey: `booking-hold:${b.actor_id}:${b.request_id}` });
  return sessionProof(s, b, context);
}
export async function openCardHold(actor: string, request: string, context: Context) {
  const { admin, b } = await booking(actor, request);
  if (b.intervention_id !== null || ["cancelled", "cancelling"].includes(b.status)) throw conflict();
  const s = await ensureSession(b, context);
  const pi = await intentProof(s, b, context);
  await record(admin, b, s, pi, "session");
  if (s.status !== "open" || !s.url) throw conflict();
  const url = new URL(s.url);
  if (url.protocol !== "https:" || url.origin !== "https://checkout.stripe.com" || url.username || url.password) throw unavailable();
  return { status: "authorization_required", url: s.url };
}
export async function authorizeCardHold(actor: string, request: string, context: Context) {
  const { admin, b } = await booking(actor, request);
  if (["cancelled", "cancelling"].includes(b.status)) throw conflict();
  if (!b.stripe_session_id) throw unavailable();
  const s = sessionProof(await context.stripe.checkout.sessions.retrieve(b.stripe_session_id), b, context);
  const pi = await intentProof(s, b, context);
  if (s.status !== "complete" || !pi || pi.status !== "requires_capture" || pi.amount_capturable !== b.expected_max_cents) throw conflict();
  await record(admin, b, s, pi, "authorize", "requires_capture");
}
/** Called only after the user's begin-cancel RPC has durably blocked submit/finalize. */
export async function releaseCardHold(actor: string, request: string, context: Context) {
  const { admin, b } = await booking(actor, request);
  if (b.intervention_id !== null || b.status !== "cancelling") throw conflict();
  const s = await ensureSession(b, context);
  let pi = await intentProof(s, b, context);
  await record(admin, b, s, pi, "session");
  let released = s;
  if (s.status === "open") {
    released = sessionProof(await context.stripe.checkout.sessions.expire(s.id), b, context);
    if (released.status !== "expired") throw unavailable();
    pi = await intentProof(released, b, context);
  }
  if (pi && pi.status !== "canceled") {
    if (!["requires_capture", "requires_payment_method", "requires_confirmation", "requires_action"].includes(pi.status)) throw conflict();
    await context.stripe.paymentIntents.cancel(pi.id, {}, { idempotencyKey: `booking-release:${actor}:${request}` });
    pi = await intentProof(released, b, context);
    if (!pi || pi.status !== "canceled") throw unavailable();
  }
  if ((!pi && released.status !== "expired") || (pi && pi.status !== "canceled")) throw unavailable();
  await record(admin, b, released, pi, "release", pi ? "canceled" : "expired");
}

/**
 * FIN-04: a dossier backed by a card hold was cancelled (the cancel RPC already succeeded). The
 * authorization is released at the provider so the customer's funds are not kept until expiry.
 *   "none"           — no card hold is attached to this dossier (nothing to release);
 *   "released"       — the provider confirms the authorization is cancelled (re-read after cancel);
 *   "release_failed" — a hold exists but its release could not be confirmed (provider down or not
 *                      configured, unexpected object). Nothing is debited either way: a cancelled
 *                      dossier can never be captured, and an uncaptured authorization expires.
 * Never throws: the cancellation itself is already recorded. Only a dossier re-read as « cancelled »
 * and owned by `actor` is ever released. The booking row is NOT rewritten here: its provider state
 * is written only by record_phone_booking_provider, which refuses a release once a dossier exists.
 */
export async function releaseCancelledDossierHold(actor: string, interventionId: string): Promise<"none" | "released" | "release_failed"> {
  let b: Booking;
  try {
    const admin = adminClient();
    const r = await admin.from("phone_booking_requests").select("actor_id,request_id,method,expected_max_cents,status,intervention_id,stripe_session_id,stripe_payment_intent_id,created_at").eq("actor_id", actor).eq("intervention_id", interventionId).eq("method", "card_hold").maybeSingle();
    if (r.error) return "release_failed";
    if (!r.data) return "none";
    b = r.data as Booking;
    if (b.actor_id !== actor || b.intervention_id !== interventionId || b.method !== "card_hold") return "release_failed";
    if (b.stripe_payment_intent_id === null) return "none"; // no authorization was ever recorded
    if (!intentId.test(b.stripe_payment_intent_id)) return "release_failed";
    const job = await admin.from("interventions").select("id,client_id,status").eq("id", interventionId).maybeSingle();
    if (job.error || !job.data || job.data.client_id !== actor || job.data.status !== "cancelled") return "release_failed";
  } catch {
    return "release_failed";
  }
  try {
    const context = cardHoldContext();
    const id = b.stripe_payment_intent_id;
    const read = async () => {
      const pi = await context.stripe.paymentIntents.retrieve(id);
      if (pi.id !== id || pi.livemode !== context.live || !metadata(pi.metadata, b) || pi.capture_method !== "manual" || pi.currency !== "eur" || pi.amount_received !== 0) throw unavailable();
      return pi;
    };
    let pi = await read();
    if (pi.status !== "canceled") {
      if (!["requires_capture", "requires_payment_method", "requires_confirmation", "requires_action"].includes(pi.status)) return "release_failed";
      await context.stripe.paymentIntents.cancel(id, {}, { idempotencyKey: `booking-dossier-release:${actor}:${b.request_id}` });
      pi = await read();
    }
    return pi.status === "canceled" ? "released" : "release_failed";
  } catch {
    return "release_failed";
  }
}

/**
 * paiement.3 — the provider reports a completed hold page (signed event). The authorization is read
 * again at the provider, then the booking is confirmed by the same writer as the browser return.
 *   "confirmed" — the dossier exists (created now, or already created by the browser return);
 *   "cancelled" — the customer cancelled meanwhile, or the authorization is no longer capturable;
 *   "unknown"   — no such booking here (another environment on the same provider account);
 *   "released"  — the booking can no longer be created: the authorization was freed at the provider.
 * A temporary failure throws: the provider delivers the event again. A delivery that finds a release
 * already begun finishes it: acknowledging it would leave the money blocked on the card.
 */
export async function confirmHoldFromProvider(actor: string, request: string): Promise<"confirmed" | "cancelled" | "unknown" | "released"> {
  const context = cardHoldContext(), started = Date.now();
  let status: string;
  try {
    const { b } = await booking(actor, request);
    // Replay long after the dossier was created (the hold may be captured since): nothing to read.
    if (b.intervention_id !== null) return "confirmed";
    if (b.status === "cancelled") return "cancelled";
    status = b.status;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return "unknown";
    throw error;
  }
  const admin = adminClient();
  if (status !== "cancelling") {
    try {
      await authorizeCardHold(actor, request, context);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) return "cancelled";
      throw error;
    }
    const confirmed = await admin.rpc("confirm_authorized_phone_booking", { p_actor: actor, p_request_id: request });
    if (!confirmed.error) return confirmed.data === "cancelled" ? "cancelled" : "confirmed";
    // A definitive refusal (the request can no longer become a dossier): free the customer's card.
    if (confirmed.error.code !== "P0001" && confirmed.error.code !== "42501") throw unavailable();
    // The proof just recorded is only valid for 30 seconds: a slow server is not a refusal.
    if (confirmed.error.code === "42501" && Date.now() - started > 20000) throw unavailable();
    const begun = await admin.rpc("begin_phone_booking_release", { p_actor: actor, p_request_id: request });
    dbError(begun.error);
    if (begun.data === "confirmed") return "confirmed";
    if (begun.data === "cancelled") return "cancelled";
  }
  await releaseCardHold(actor, request, context);
  const closed = await admin.rpc("complete_phone_booking_release", { p_actor: actor, p_request_id: request });
  dbError(closed.error);
  return "released";
}
