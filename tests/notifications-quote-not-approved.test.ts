import assert from "node:assert/strict";
import test from "node:test";
import { kindsForRole, notificationLabel, preferenceLabel } from "../lib/features/notifications/kinds";

// ENT-12 — migration 20261122150000 stores the artisan's notice under approval_decided with
// payload.subject = "quote_not_approved".
test("an internal refusal of the quote is labelled for the artisan and can be muted by them", () => {
  assert.equal(notificationLabel({ kind: "approval_decided", payload: { subject: "quote_not_approved", reference: "INT-ABC123" } }), "Devis non approuvé par le client");
  // The organisation's own decision notice keeps its label; the subject alone never relabels another kind.
  assert.equal(notificationLabel({ kind: "approval_decided", payload: { decision: "rejected" } }), "Décision d’approbation interne");
  assert.equal(notificationLabel({ kind: "quote_rejected", payload: { subject: "quote_not_approved" } }), "Devis refusé");
  assert.ok(kindsForRole("artisan").includes("approval_decided"), "the artisan can mute the kind they now receive");
  assert.ok(!kindsForRole("client").includes("approval_decided"));
  assert.match(preferenceLabel("approval_decided"), /non approuvé par le client/);
});

test("lot paiement : un avis de règlement de la plateforme n’est pas présenté comme un rappel personnel", () => {
  assert.equal(notificationLabel({ kind: "payment_reminder", payload: { reason: "payout_account_required" } }), "Compte de versement à terminer");
  for (const reason of ["hold_settlement_due", "hold_settlement_reminder"]) assert.equal(notificationLabel({ kind: "payment_reminder", payload: { reason } }), "Règlement à valider");
  assert.equal(notificationLabel({ kind: "payment_reminder", payload: { reason: "constructor" } }), notificationLabel({ kind: "payment_reminder" }));
});
