// paiement.1 — a Checkout ledger that never received a provider session must free the dossier.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkoutClosingMessage, sessionlessCheckoutStep, SESSIONLESS_RELEASE_MS, SESSIONLESS_REUSE_MS } from "../lib/features/payments/checkout";

const hour = 3600000, t0 = Date.parse("2026-12-26T10:00:00Z");

test("paiement.1 : sans session, le même essai est repris 23 h, attend jusqu’à 24 h 30, puis est libéré", () => {
  assert.equal(SESSIONLESS_REUSE_MS, 23 * hour);
  assert.equal(SESSIONLESS_RELEASE_MS, 24.5 * hour);
  assert.equal(sessionlessCheckoutStep("preparing", t0, t0 + 1000), "create");
  assert.equal(sessionlessCheckoutStep("preparing", t0, t0 + 23 * hour - 1), "create");
  assert.equal(sessionlessCheckoutStep("preparing", t0, t0 + 23 * hour), "wait");
  assert.equal(sessionlessCheckoutStep("preparing", t0, t0 + 24.5 * hour - 1), "wait");
  assert.equal(sessionlessCheckoutStep("preparing", t0, t0 + 24.5 * hour), "release");
  // Ligne laissée en « needs_review » par l’ancienne version : jamais de nouvelle création dessus.
  assert.equal(sessionlessCheckoutStep("needs_review", t0, t0 + hour), "wait");
  assert.equal(sessionlessCheckoutStep("needs_review", t0, t0 + 48 * hour), "release");
});

test("paiement.1 : pendant l’attente, le message dit que rien n’est débité et quand réessayer", () => {
  assert.match(checkoutClosingMessage(t0, t0 + 23 * hour), /Rien n’a été débité ; réessayez dans 2 heures environ\./);
  assert.match(checkoutClosingMessage(t0, t0 + 24 * hour), /réessayez dans une heure environ\./);
  assert.doesNotMatch(checkoutClosingMessage(t0, t0 + 24 * hour), /assistance/);
});

test("paiement.1 : le compte de l’artisan est vérifié avant toute écriture, et l’attente n’écrit plus « needs_review »", () => {
  const code = readFileSync(new URL("../lib/features/payments/checkout.ts", import.meta.url), "utf8");
  const verified = code.indexOf('admin.rpc("platform_checkout_source"'), begun = code.indexOf('db.rpc("begin_platform_checkout_with_saved_customer"');
  assert.ok(verified > 0 && begun > verified);
  assert.ok(code.indexOf("transfersActive(stripe,planned.data.account_id)") < begun);
  assert.equal(code.split('reconcile(admin,l,"needs_review")').length - 1, 1);
  assert.match(code, /notify_recipient_account_required/);
});
