// paiement.7 — the operations status lists every payment setting that is missing or wrong.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripeReadFailure, stripeSetupChecks } from "../lib/features/payments/configuration";

const full = {
  STRIPE_SECRET_KEY: "sk_test_FAKELOCALONLY0001", STRIPE_WEBHOOK_SECRET: "whsec_FAKEPLATFORM01", STRIPE_CONNECT_WEBHOOK_SECRET: "whsec_FAKECONNECT001",
  PLATFORM_FEE_BPS: "1000", STRIPE_CONNECT_COUNTRY: "FR",
  PLATFORM_REFUND_POLICY_VERSION: "2026-12-26", PLATFORM_REFUND_REVERSE_TRANSFER: "true", PLATFORM_REFUND_APPLICATION_FEE: "false",
};
const states = (env: Record<string, string | undefined>, recorded: boolean | null | undefined) => Object.fromEntries(stripeSetupChecks(env, recorded).map(c => [c.key, c.state]));

test("paiement.7 : réglage complet ⇒ tout est bon, l’empreinte reste annoncée fermée", () => {
  assert.deepEqual(states(full, false), { payment_webhook: "ok", payment_webhook_connect: "ok", payment_fee: "ok", payment_country: "ok", payment_mode: "ok", payment_refunds: "ok", payment_card_hold: "not_configured" });
  const text = JSON.stringify(stripeSetupChecks(full, false));
  assert.doesNotMatch(text, /sk_test_|whsec_FAKE/, "aucun secret dans la réponse");
  assert.match(text, /10 % de chaque paiement/);
});

test("paiement.7 : chaque oubli ou erreur de saisie a sa ligne", () => {
  assert.deepEqual(states({ STRIPE_SECRET_KEY: full.STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET: full.STRIPE_WEBHOOK_SECRET }, null),
    { payment_webhook: "ok", payment_webhook_connect: "not_configured", payment_fee: "not_configured", payment_country: "not_configured", payment_mode: "not_configured", payment_refunds: "not_configured", payment_card_hold: "not_configured" });
  assert.equal(states({ ...full, STRIPE_WEBHOOK_SECRET: "mauvais-secret" }, false).payment_webhook, "error");
  assert.equal(states({ ...full, STRIPE_CONNECT_WEBHOOK_SECRET: full.STRIPE_WEBHOOK_SECRET }, false).payment_webhook_connect, "error");
  assert.equal(states({ ...full, PLATFORM_FEE_BPS: "dix" }, false).payment_fee, "error");
  assert.equal(states({ ...full, PLATFORM_FEE_BPS: "10000" }, false).payment_fee, "error");
  assert.equal(states({ ...full, STRIPE_CONNECT_COUNTRY: "France" }, false).payment_country, "error");
  assert.equal(states({ ...full, PLATFORM_REFUND_APPLICATION_FEE: undefined }, false).payment_refunds, "not_configured");
});

test("paiement.9 / o1 : la clé et le mode enregistré dans la base doivent être d’accord", () => {
  assert.equal(states(full, true).payment_mode, "error");
  assert.match(stripeSetupChecks(full, true).find(c => c.key === "payment_mode")!.detail, /clé est de test mais la base est réglée en mode réel/);
  assert.equal(states({ ...full, STRIPE_SECRET_KEY: "sk_live_FAKELOCALONLY0001" }, true).payment_mode, "ok");
  assert.equal(states(full, undefined).payment_mode, "unknown");
  assert.equal(states({ ...full, STRIPE_SECRET_KEY: undefined }, false).payment_mode, "not_configured");
});

test("paiement.7 : l’empreinte n’est « ouverte » qu’avec son interrupteur", () => {
  assert.equal(states({ ...full, GUEST_SETTLEMENT_ENABLED: "true" }, false).payment_card_hold, "ok");
  assert.equal(states({ ...full, STRIPE_SECRET_KEY: "sk_live_FAKELOCALONLY0001", STRIPE_LIVE_PAYMENTS_ENABLED: "true", GUEST_SETTLEMENT_ENABLED: "true" }, true).payment_card_hold, "not_configured");
});

test("paiement.7 : l’état des opérations fait une vraie lecture chez Stripe et ne recopie jamais son message", () => {
  assert.match(stripeReadFailure({ type: "StripeAuthenticationError", message: "Invalid API Key provided: sk_test_xxx" }), /refuse la clé/);
  assert.doesNotMatch(stripeReadFailure({ type: "StripeInvalidRequestError", message: "sk_test_xxx" }), /sk_test/);
  const route = readFileSync(new URL("../app/api/admin/operations-status/route.ts", import.meta.url), "utf8");
  assert.match(route, /stripeClient\(\)\.checkout\.sessions\.list\(\{ limit: 1 \}\)/);
  assert.match(route, /stripe_operations_state/);
  assert.match(route, /payment_last_event/);
});
