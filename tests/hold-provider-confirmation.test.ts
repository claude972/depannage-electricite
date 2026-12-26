// paiement.3 — a completed hold page confirms the booking without the customer's browser, or frees the card.
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, ApiError, fakeServerHelpers } from "./documents/harness";

const ACTOR = "10000000-0000-4000-8000-000000000001", REQ = "50000000-0000-4000-8000-000000000001";
const ENV = { STRIPE_SECRET_KEY: "sk_test_abcdefgh12345678", NEXT_PUBLIC_APP_URL: "https://app.example" };
const TAGS = { booking_actor: ACTOR, booking_request: REQ, booking_method: "card_hold" };
type Options = { booking?: Record<string, unknown> | null; pi?: Record<string, unknown>; confirm?: { data?: string; error?: { code: string; message?: string } }; begun?: string; cancelFails?: boolean; onConfirm?: () => void };
function fixture(o: Options = {}) {
  const calls: string[] = [];
  const booking: Record<string, unknown> | null = o.booking === null ? null : { actor_id: ACTOR, request_id: REQ, method: "card_hold", expected_max_cents: 18000, status: "checkout_open", intervention_id: null, stripe_session_id: "cs_test_hold", stripe_payment_intent_id: "pi_hold", created_at: new Date().toISOString(), ...o.booking };
  const pi: Record<string, unknown> = { id: "pi_hold", livemode: false, metadata: TAGS, capture_method: "manual", currency: "eur", amount: 18000, amount_received: 0, amount_capturable: 18000, status: "requires_capture", ...o.pi };
  const session = { id: "cs_test_hold", mode: "payment", livemode: false, client_reference_id: REQ, metadata: TAGS, currency: "eur", amount_total: 18000, status: "complete", payment_intent: "pi_hold" };
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: booking ? { ...booking } : null, error: null }) };
  const admin = { from: () => q, rpc: async (name: string, args: Record<string, unknown>) => {
    calls.push(name === "record_phone_booking_provider" ? `record:${args.p_action}:${args.p_state}` : name);
    if (name === "confirm_authorized_phone_booking") o.onConfirm?.();
    if (name === "confirm_authorized_phone_booking") return { data: o.confirm?.data ?? "confirmed", error: o.confirm?.error ?? null };
    if (name === "begin_phone_booking_release") { if (booking) booking.status = "cancelling"; return { data: o.begun ?? "cancelling", error: null }; }
    return { data: null, error: null };
  } };
  const stripe = {
    checkout: { sessions: { retrieve: async () => ({ ...session }) } },
    paymentIntents: {
      retrieve: async () => ({ ...pi }),
      cancel: async (id: string, _b: unknown, options: { idempotencyKey: string }) => { if (o.cancelFails) throw Error("provider down"); calls.push(`cancel:${id}:${options.idempotencyKey}`); pi.status = "canceled"; return { ...pi }; },
    },
  };
  const module = loadModule("lib/features/guest/card-hold.ts", { "@/lib/supabase/server": { ...fakeServerHelpers({ db: {} }), adminClient: () => admin, ApiError }, "@/lib/supabase/stripe": { stripeClient: () => stripe }, "node:process": { env: ENV } });
  return { calls, run: () => (module.confirmHoldFromProvider as (a: string, r: string) => Promise<string>)(ACTOR, REQ) };
}

test("paiement.3 : autorisation relue chez Stripe puis demande créée, sans le navigateur du client", async () => {
  const f = fixture();
  assert.equal(await f.run(), "confirmed");
  assert.deepEqual(f.calls, ["record:authorize:requires_capture", "confirm_authorized_phone_booking"]);
});
test("paiement.3 : rejouable — déjà créée par le retour du navigateur, annulée, ou inconnue ici : rien n’est créé", async () => {
  assert.equal(await fixture({ booking: { status: "confirmed", intervention_id: "20000000-0000-4000-8000-000000000001" } }).run(), "confirmed");
  // Same event delivered again once the hold has been captured: acknowledged, not an endless error.
  const captured = fixture({ booking: { status: "confirmed", intervention_id: "20000000-0000-4000-8000-000000000001" }, pi: { status: "succeeded", amount_received: 15000, amount_capturable: 0 } });
  assert.equal(await captured.run(), "confirmed"); assert.deepEqual(captured.calls, []);
  const f = fixture({ booking: { status: "cancelled" } });
  assert.equal(await f.run(), "cancelled"); assert.deepEqual(f.calls, []);
  const unknown = fixture({ booking: null });
  assert.equal(await unknown.run(), "unknown"); assert.deepEqual(unknown.calls, []);
  assert.equal(await fixture({ confirm: { data: "cancelled" } }).run(), "cancelled");
  // Authorization no longer capturable at the provider: nothing is confirmed.
  const gone = fixture({ pi: { status: "canceled", amount_capturable: 0 } });
  assert.equal(await gone.run(), "cancelled"); assert.deepEqual(gone.calls, []);
});
test("paiement.3 : demande impossible à créer ⇒ l’autorisation est relâchée ; panne passagère ⇒ nouvel essai", async () => {
  const refused = fixture({ confirm: { error: { code: "P0001", message: "Request key already bound" } } });
  assert.equal(await refused.run(), "released");
  assert.deepEqual(refused.calls, ["record:authorize:requires_capture", "confirm_authorized_phone_booking", "begin_phone_booking_release", "record:session:null", `cancel:pi_hold:booking-release:${ACTOR}:${REQ}`, "record:release:canceled", "complete_phone_booking_release"]);
  // The browser return won meanwhile: nothing is released.
  const raced = fixture({ confirm: { error: { code: "42501" } }, begun: "confirmed" });
  assert.equal(await raced.run(), "confirmed"); assert.equal(raced.calls.some(c => c.startsWith("cancel:")), false);
  const down = fixture({ confirm: { error: { code: "53300" } } });
  await assert.rejects(down.run(), (e: unknown) => e instanceof ApiError && e.status === 503);
  assert.equal(down.calls.includes("begin_phone_booking_release"), false);
});
test("paiement.3 : libération interrompue ⇒ erreur, puis l’envoi suivant de Stripe la termine", async () => {
  const cut = fixture({ confirm: { error: { code: "P0001" } }, cancelFails: true });
  await assert.rejects(cut.run());
  assert.equal(cut.calls.includes("complete_phone_booking_release"), false);
  const next = fixture({ booking: { status: "cancelling" } });
  assert.equal(await next.run(), "released");
  assert.deepEqual(next.calls, ["record:session:null", `cancel:pi_hold:booking-release:${ACTOR}:${REQ}`, "record:release:canceled", "complete_phone_booking_release"]);
});
test("paiement.3 : serveur trop lent (preuve de 30 secondes périmée) ⇒ nouvel essai, la carte valide n’est pas relâchée", async () => {
  const now = Date.now; let late = 0;
  const slow = fixture({ confirm: { error: { code: "42501" } }, onConfirm: () => { late = 40000; } });
  Date.now = () => now() + late;
  try { await assert.rejects(slow.run(), (e: unknown) => e instanceof ApiError && e.status === 503); } finally { Date.now = now; }
  assert.equal(slow.calls.includes("begin_phone_booking_release"), false);
});
