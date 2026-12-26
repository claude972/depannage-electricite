import test from "node:test";
import assert from "node:assert/strict";
import { PLATFORM_COMMISSION_BPS, NETWORK_COMMISSION_TEXT } from "../shared/commercial-facts";
import { debitStatus, matchesIntent } from "../lib/features/artisan-dues/debit";
const attempt = {
  id: "a",
  due_id: "d",
  amount_cents: 3000,
  customer_id: "cus_x",
  method_id: "pm_x",
  mandate_id: "mandate_x",
  live: false,
  intent_id: "pi_x",
};
const pi = {
  id: "pi_x",
  amount: 3000,
  currency: "eur",
  customer: "cus_x",
  payment_method: "pm_x",
  livemode: false,
  metadata: { dd_attempt: "a", dd_due: "d" },
  status: "succeeded",
  amount_received: 3000,
  latest_charge: {
    disputed: false,
    refunded: false,
    amount_refunded: 0,
    paid: true,
    status: "succeeded",
    payment_method_details: { sepa_debit: { mandate: "mandate_x" } },
  },
};
test("15 % sur carte et espèces", () => {
  assert.equal(PLATFORM_COMMISSION_BPS, 1500);
  assert.match(NETWORK_COMMISSION_TEXT, /15 %.*espèces/);
});
test("aucune autre créance, devise, compte ou environnement accepté", () => {
  assert(matchesIntent(pi, attempt));
  for (const key of ["id", "amount", "currency", "customer", "payment_method", "livemode", "metadata"])
    assert(!matchesIntent({ ...pi, [key]: null }, attempt), key);
});
test("un débit différé ou contesté ne vaut pas règlement", () => {
  assert.equal(debitStatus(pi), "paid");
  for (const status of ["processing", "requires_confirmation", "requires_action"])
    assert.equal(debitStatus({ ...pi, status }), "processing");
  for (const status of ["canceled", "requires_payment_method"]) assert.equal(debitStatus({ ...pi, status }), "failed");
  for (const patch of [{ disputed: true }, { amount_refunded: 1 }, { refunded: true }])
    assert.equal(debitStatus({ ...pi, latest_charge: { ...pi.latest_charge, ...patch } }), "disputed");
  assert.notEqual(debitStatus({ ...pi, amount_received: 0 }), "paid");
});
