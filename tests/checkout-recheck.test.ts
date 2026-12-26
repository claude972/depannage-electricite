// paiement.8 — Finance reads a waiting Checkout again at the provider and replays the provider event.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeServerHelpers, loadModule, ApiError } from "./documents/harness";

const L = "60000000-0000-4000-8000-000000000001", Q = "50000000-0000-4000-8000-000000000001", A = "30000000-0000-4000-8000-000000000001";
function fixture(o: { session?: Record<string, unknown>; events?: Record<string, unknown>[]; authorize?: { code: string; message?: string }; scope?: boolean; linkFails?: boolean; confirmFails?: boolean } = {}) {
  const calls: { name: string; args?: Record<string, unknown> }[] = [];
  const session = { object: "checkout.session", id: "cs_test_QA", mode: "payment", livemode: false, client_reference_id: Q, metadata: { quote_id: Q, platform_checkout_id: L }, currency: "eur", amount_total: 12000, created: 1798000000, status: "complete", payment_status: "paid", ...o.session };
  const paidEvent = { id: "evt_REAL", type: "checkout.session.completed", livemode: false, data: { object: session } };
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { status: o.confirmFails ? "open" : "paid" }, error: null }) };
  const db = { from: () => q, rpc: async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    if (name === "authorize_checkout_recheck") return o.authorize ? { data: null, error: o.authorize } : { data: { id: L, quote_id: Q, actor_id: A, session_id: "cs_test_QA", amount_cents: 12000, currency: "eur", status: "open", created_at: "2026-12-26T10:00:00Z" }, error: null };
    if (name === "finance_waiting_checkouts") return o.scope === false ? { data: null, error: { code: "42501" } } : { data: [{ id: L, intervention_id: Q, status: "open", amount_cents: 12000, currency: "eur", created_at: "2026-12-26T10:00:00Z", expires_at: null }], error: null };
    if (name === "stripe_checkout_link_context") return o.linkFails ? { data: null, error: { code: "57014" } } : { data: null, error: null };
    if (name === "confirm_stripe_payment" && o.confirmFails) return { data: null, error: { code: "57014" } };
    return { data: true, error: null };
  } };
  const stripe = {
    checkout: { sessions: { retrieve: async (id: string) => { calls.push({ name: "provider_session:" + id }); return session; } } },
    events: { list: (params: Record<string, unknown>) => { calls.push({ name: "provider_events", args: params }); return { async *[Symbol.asyncIterator]() { yield* (o.events ?? [{ id: "evt_OTHER", type: "checkout.session.completed", livemode: false, data: { object: { id: "cs_test_OTHER", payment_status: "paid" } } }, paidEvent]); } }; } },
  };
  const module = loadModule("lib/features/payments/checkout-recheck.ts", {
    "node:process": { env: { STRIPE_SECRET_KEY: "sk_test_FAKE_LOCAL_ONLY" } },
    "@/lib/supabase/server": { ...fakeServerHelpers({ db }), authenticatedClient: async () => ({ db, user: { id: A } }), adminClient: () => db, ApiError },
    "@/lib/supabase/stripe": { stripeClient: () => stripe },
  }) as { recheckCheckout(r: Request, c: { params: Promise<{ id: string }> }): Promise<Response>; waitingCheckouts(r: Request): Promise<Response> };
  const post = (origin = "https://app.example") => module.recheckCheckout(new Request(`https://app.example/api/platform-operations/finance/checkouts/${L}/recheck`, { method: "POST", headers: { origin } }), { params: Promise.resolve({ id: L }) });
  return { calls, post, list: () => module.waitingCheckouts(new Request("https://app.example/api/platform-operations/finance/checkouts")), names: () => calls.map(c => c.name) };
}

test("paiement.8 : payé chez Stripe ⇒ l’événement de Stripe est rejoué par le même traitement que le webhook", async () => {
  const f = fixture();
  const r = await f.post();
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.outcome, "paid"); assert.match(body.message, /dossier est maintenant réglé/);
  const confirm = f.calls.find(c => c.name === "confirm_stripe_payment")!;
  assert.deepEqual({ ...confirm.args }, { p_event_id: "evt_REAL", p_event_type: "checkout.session.completed", p_session_id: "cs_test_QA", p_quote_id: Q, p_amount: 12000, p_currency: "eur" });
  assert.ok(f.names().indexOf("authorize_checkout_recheck") < f.names().indexOf("provider_session:cs_test_QA"), "autorisé avant toute lecture");
  assert.ok(f.names().includes("assert_platform_checkout_event"));
  assert.doesNotMatch(JSON.stringify(body), /cs_test|evt_/);
});

test("paiement.8 : expiré ⇒ libéré ; encore ouvert ⇒ rien ; banque en attente ⇒ noté", async () => {
  const expired = fixture({ session: { status: "expired", payment_status: "unpaid" } });
  assert.equal((await (await expired.post()).json()).outcome, "expired");
  assert.deepEqual({ ...expired.calls.find(c => c.name === "reconcile_platform_checkout")!.args }, { p_id: L, p_actor: A, p_session: "cs_test_QA", p_state: "expired" });
  const open = fixture({ session: { status: "open", payment_status: "unpaid" } });
  assert.equal((await (await open.post()).json()).outcome, "open");
  assert.deepEqual(open.names(), ["authorize_checkout_recheck", "provider_session:cs_test_QA"]);
  const bank = fixture({ session: { status: "complete", payment_status: "unpaid" } });
  assert.equal((await (await bank.post()).json()).outcome, "awaiting_bank");
  assert.equal(bank.names().includes("confirm_stripe_payment"), false);
});

test("paiement.8 : aucune écriture si la session lue ne correspond pas, si l’événement manque ou si l’accès est refusé", async () => {
  for (const session of [{ amount_total: 11999 }, { livemode: true }, { metadata: { quote_id: Q, platform_checkout_id: Q } }, { client_reference_id: "other" }]) {
    const f = fixture({ session });
    assert.equal((await f.post()).status, 409);
    assert.equal(f.names().some(n => n === "confirm_stripe_payment" || n === "reconcile_platform_checkout"), false);
  }
  const missing = fixture({ events: [] });
  const r = await missing.post();
  assert.equal(r.status, 409); assert.match((await r.json()).error, /renvoyez-le/);
  assert.equal(missing.names().includes("confirm_stripe_payment"), false);
  assert.equal((await fixture({ authorize: { code: "42501" } }).post()).status, 403);
  const mfa = await fixture({ authorize: { code: "PT403", message: "platform_mfa_required" } }).post();
  assert.equal(mfa.status, 403); assert.equal((await mfa.json()).code, "platform_mfa_required");
  assert.equal((await fixture({ authorize: { code: "P0001", message: "Checkout is not waiting" } }).post()).status, 409);
  const foreign = fixture();
  assert.equal((await foreign.post("https://foreign.example")).status, 403); assert.equal(foreign.calls.length, 0);
});

test("paiement.8 : Finance liste les paiements sans confirmation depuis plus de 30 minutes", async () => {
  const r = await fixture().list();
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).checkouts.map((c: { id: string; status: string }) => [c.id, c.status]), [[L, "open"]]);
  assert.equal((await fixture({ scope: false }).list()).status, 403);
});

test("paiement.8 : paiement enregistré mais rattachement incomplet ⇒ « réglé » ; paiement non enregistré ⇒ jamais « réglé »", async () => {
  const linked = await fixture({ linkFails: true }).post();
  assert.equal(linked.status, 200); assert.equal((await linked.json()).outcome, "paid");
  const refused = await fixture({ confirmFails: true }).post();
  assert.equal(refused.status, 503); assert.equal((await refused.json()).outcome, undefined);
});
