import assert from "node:assert/strict";
import test from "node:test";
import { kindsForRole, notificationIcon, notificationLabel, preferenceLabel } from "../../lib/features/notifications/kinds";
import { NOTIFICATION_KINDS } from "../../lib/features/notifications/types";

// 2026-12-26 — one event, one notification, named for what happened: every decision on an artisan
// application is stored under account_approved / account_suspended with the decision in its payload
// (migration 20261226110001).
test("a decision on an application is labelled by the decision, not by the generic kind", () => {
  const label = (kind: "account_approved" | "account_suspended", payload: Record<string, unknown>) => notificationLabel({ kind, payload });
  assert.equal(label("account_approved", { application_decision: "approve" }), "Candidature approuvée");
  assert.equal(label("account_approved", { application_decision: "reinstate" }), "Compte professionnel réactivé");
  assert.equal(label("account_suspended", { application_decision: "request_changes" }), "Candidature à corriger");
  assert.equal(label("account_suspended", { application_decision: "request_changes", definitive: true }), "Candidature refusée");
  assert.equal(label("account_suspended", { application_decision: "suspend" }), "Compte professionnel suspendu");
  assert.equal(label("account_approved", { application_decision: "request_changes", reopened: true }), "Candidature rouverte");
  // A request for corrections is not shown with the padlock of a suspension.
  assert.equal(notificationIcon({ kind: "account_suspended", payload: { application_decision: "request_changes" } }), "badge");
  assert.equal(notificationIcon({ kind: "account_suspended", payload: { application_decision: "suspend" } }), "lock");
  // Without a decision, or under another kind, the kind's own label stays.
  assert.equal(label("account_suspended", {}), "Candidature à corriger, refusée ou compte suspendu");
  assert.equal(notificationLabel({ kind: "message_received", payload: { application_decision: "suspend" } }), "Nouveau message");
});

// Migrations 20261226110003 and 20261226110004: team, review and warranty events.
test("team, review and warranty events are labelled by their subject and can be muted by their recipients", () => {
  assert.ok(NOTIFICATION_KINDS.includes("team_updated") && NOTIFICATION_KINDS.includes("review_updated"));
  assert.equal(notificationLabel({ kind: "team_updated", payload: { subject: "team_invitation" } }), "Invitation d’équipe");
  assert.equal(notificationLabel({ kind: "team_updated", payload: { subject: "team_assigned" } }), "Mission affectée par l’équipe");
  assert.equal(notificationLabel({ kind: "team_updated", payload: { subject: "team_unassigned" } }), "Mission retirée par l’équipe");
  assert.equal(notificationLabel({ kind: "review_updated", payload: { subject: "contestation_decided" } }), "Décision sur une contestation d’avis");
  assert.equal(notificationLabel({ kind: "review_updated", payload: { subject: "review_restored" } }), "Avis de nouveau publié");
  assert.equal(notificationLabel({ kind: "warranty_updated", payload: { subject: "warranty_requested" } }), "Nouvelle demande de garantie");
  assert.equal(notificationLabel({ kind: "warranty_updated", payload: { status: "resolved" } }), "Demande de garantie");
  // The subject of another kind never relabels a notification.
  assert.equal(notificationLabel({ kind: "review_updated", payload: { subject: "team_assigned" } }), preferenceLabel("review_updated"));
  // An invitation reaches an account of any role; reviews and warranty requests reach the artisan.
  for (const role of ["client", "manager", "artisan"]) assert.ok(kindsForRole(role).includes("team_updated"), role);
  assert.ok(kindsForRole("artisan").includes("review_updated") && kindsForRole("artisan").includes("warranty_updated"));
  assert.ok(!kindsForRole("client").includes("review_updated"));
});

// Migration 20261226120004 (p6.7): an issued invoice is announced under payment_confirmed.
test("an issued invoice is labelled « Facture disponible », a confirmed payment keeps its label", () => {
  assert.equal(notificationLabel({ kind: "payment_confirmed", payload: { subject: "invoice_issued", number: "F2026-000001" } }), "Facture disponible");
  assert.notEqual(notificationLabel({ kind: "payment_confirmed", payload: {} }), "Facture disponible");
  assert.notEqual(notificationLabel({ kind: "message_received", payload: { subject: "invoice_issued" } }), "Facture disponible");
});
