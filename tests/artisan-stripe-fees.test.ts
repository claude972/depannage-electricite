import test from "node:test";
import assert from "node:assert/strict";
import { fakeServerHelpers, loadModule } from "./documents/harness";

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function setup(hold = false, key = "sk_test_fixture") {
  const source = {
    payment_id: id(1), ledger_id: id(2), quote_id: id(3), intervention_id: id(4), artisan_id: id(5),
    session_id: "cs_test_QA", amount_cents: 12000, commission_cents: 1800, account_id: "acct_QA",
    live: false, hold: hold ? { request_id: id(6), actor_id: id(7), intent_id: "pi_QA", charge_id: "ch_QA", transfer_id: "tr_QA", authorized_max: 15000 } : null,
  };
  const metadata = hold ? { booking_actor: id(7), booking_request: id(6), booking_method: "card_hold" }
    : { quote_id: id(3), platform_checkout_id: id(2) };
  const tx = { id: "txn_QA", object: "balance_transaction", source: "ch_QA", currency: "eur", amount: 12000, fee: 205, net: 11795, type: "charge", fee_details: [{ type: "stripe_fee", amount: 205, currency: "eur", application: null }] };
  const payment = { livemode: false, status: "succeeded", currency: "eur", metadata, amount: hold ? 15000 : 12000, application_fee_amount: hold ? null : 1800, transfer_data: hold ? null : { destination: "acct_QA" } };
  const charge = { ...payment, id: "ch_QA", object: "charge", paid: true, captured: true, amount_captured: 12000, payment_intent: "pi_QA", transfer: hold ? null : "tr_QA", amount_refunded: 0, disputed: false, refunded: false, payment_method_details: { type: "card" }, balance_transaction: tx };
  const intent = { ...payment, id: "pi_QA", object: "payment_intent", latest_charge: charge, amount_received: 12000, amount_capturable: 0, capture_method: hold ? "manual" : "automatic_async", on_behalf_of: null };
  const session = { id: source.session_id, object: "checkout.session", livemode: false, mode: "payment", status: "complete", payment_status: "paid", amount_total: payment.amount, currency: "eur", metadata, client_reference_id: hold ? id(6) : id(3), payment_intent: intent };
  const transfer = { id: "tr_QA", object: "transfer", livemode: false, amount: hold ? 10200 : 12000, currency: "eur", destination: "acct_QA", source_transaction: "ch_QA", reversed: false, amount_reversed: 0, metadata: { settlement_id: id(2), actor_id: id(7) }, transfer_group: "guest-settlement:" + id(2) };
  const account = { id: "acct_QA", livemode: false, metadata: { artisan_id: id(5) } };
  const stripe = { checkout: { sessions: { retrieve: async () => session } }, transfers: { retrieve: async () => transfer }, v2: { core: { accounts: { retrieve: async () => account } } } };
  const writes: Record<string, unknown>[] = [];
  const db = { rpc: async (name: string, args: Record<string, unknown>) => {
    if (name === "claim_artisan_stripe_fees") return { data: [source], error: null };
    if (name === "record_artisan_stripe_fee") { writes.push(args); return { data: true, error: null }; }
    if (name === "artisan_stripe_fee_proof") return { data: { source, fee: 205, charge: "ch_QA", intent: "pi_QA", transaction: "txn_QA" }, error: null };
    throw Error(name);
  } };
  const api = loadModule("lib/features/artisan-dues/stripe-fees.ts", {
    "@/lib/supabase/server": { ...fakeServerHelpers({ db }), adminClient: () => db },
    "@/lib/supabase/stripe": { stripeClient: () => stripe },
  }, { STRIPE_SECRET_KEY: key }) as typeof import("../lib/features/artisan-dues/stripe-fees");
  return { api, source, account, session, intent, charge, tx, transfer, writes };
}

test("Checkout et empreinte partielle : seuls les frais réels Stripe sont inscrits", async () => {
  for (const hold of [true, false]) {
    const f = setup(hold);
    assert.equal((await f.api.syncArtisanStripeFees()).recorded, 1);
    assert.equal(f.writes[0].p_fee, 205);
    assert.equal(f.writes[0].p_transaction, "txn_QA");
    assert.equal(f.writes[0].p_charge, "ch_QA");
  }
});

test("décalage, remboursements, mode, compte et preuves incohérentes : aucun prélèvement", async () => {
  for (const patch of [
    (f: ReturnType<typeof setup>) => Object.assign(f.charge, { balance_transaction: null }),
    f => f.charge.amount_refunded++, f => f.charge.disputed = true, f => f.transfer.amount_reversed++,
    f => f.session.livemode = true, f => f.account.metadata.artisan_id = id(8), f => f.intent.amount_received--,
    f => f.tx.source = "ch_other", f => f.tx.net++, f => f.tx.fee_details[0].type = "application_fee",
    f => f.tx.fee_details[0].amount++, f => f.transfer.destination = "acct_other",
  ] as Array<(f: ReturnType<typeof setup>) => unknown>) {
    const f = setup(); patch(f);
    assert.equal((await f.api.syncArtisanStripeFees()).recorded, 0);
    assert.equal(f.writes.length, 0);
  }
  assert.equal((await setup(false, "sk_live_fixture").api.syncArtisanStripeFees()).checked, 0);
});

test("le contrôle juste avant le débit relit la preuve et refuse toute modification", async () => {
  for (const hold of [true, false]) {
    const f = setup(hold);
    assert.equal(await f.api.verifyArtisanStripeFee(id(1)), true);
    assert.equal(await f.api.verifyArtisanStripeFee(id(2)), false);
    f.tx.id = "txn_changed";
    assert.equal(await f.api.verifyArtisanStripeFee(id(1)), false);
    f.tx.id = "txn_QA";
    f.charge.amount_refunded++;
    assert.equal(await f.api.verifyArtisanStripeFee(id(1)), false);
    assert.equal(f.writes.length, 0);
  }
});

test("une autre ligne de frais ne majore pas la dette artisan", async () => {
  const f = setup();
  f.tx.fee_details.push({ type: "tax", amount: 10, currency: "eur", application: null });
  f.tx.net -= 10;
  f.tx.fee += 10;
  assert.equal((await f.api.syncArtisanStripeFees()).recorded, 1);
  assert.equal(f.writes[0].p_fee, 205);
});
