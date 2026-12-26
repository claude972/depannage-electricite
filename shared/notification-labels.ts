// Label of every notification, shared by the website and the mobile app (Metro only reads shared/).
// lib/features/notifications/kinds.ts adds what only the website needs: icons, preferences, roles.
import type { NotificationKind } from "../lib/features/notifications/types";
/** A kind unknown to this version (older app, newer server) is labelled « Notification ». */
type LabelledNotification = { kind: string; payload?: Record<string, unknown> | null };
// User-facing French labels of each notification kind (preferences panel, filters). No internal names.
export const KIND_LABELS: Record<NotificationKind, string> = {
  mission_assigned: "Électricien attribué à ma demande",
  mission_received: "Mission qui m’est attribuée",
  // Reaches the artisan who is removed and the requesters whose electrician is.
  mission_reassigned: "Changement d’attribution",
  quote_received: "Devis reçu",
  quote_rejected: "Devis refusé",
  quote_accepted: "Devis accepté",
  work_started: "Intervention commencée",
  work_completed: "Intervention terminée",
  payment_confirmed: "Règlement confirmé",
  payment_reminder: "Rappel personnel de règlement",
  mission_cancelled: "Demande annulée",
  appointment_saved: "Rendez-vous enregistré",
  appointment_reminder: "Rappel de rendez-vous",
  credential_reminder: "Échéance de justificatif",
  compliance_reminder: "Échéance de conformité",
  message_received: "Nouveau message",
  account_approved: "Candidature ou compte approuvé",
  account_suspended: "Candidature à corriger, refusée ou compte suspendu",
  approval_requested: "Approbation interne requise",
  approval_decided: "Décision d’approbation interne",
  support_replied: "Réponse de l’assistance",
  support_status_changed: "Suivi d’une demande d’assistance",
  member_joined: "Nouveau membre dans l’organisation",
  membership_removed: "Accès à une organisation retiré",
  mission_offered: "Nouvelle demande disponible",
  warranty_updated: "Demande de garantie",
  team_updated: "Équipe : invitation ou mission affectée",
  review_updated: "Avis client ou contestation d’avis",
};
/** CLI-07 — quote amendments reuse the closest stored kind (the `notifications.kind` list has no
 *  amendment kind); `payload.subject = "quote_amendment"` and its event give the label shown, so an
 *  amendment is never presented as « Devis reçu ». Unknown payloads fall back to the kind label. */
const AMENDMENT_EVENT_LABELS: Record<string, string> = {
  proposed: "Avenant proposé",
  withdrawn: "Avenant retiré",
  accepted: "Avenant accepté",
  rejected: "Avenant refusé",
};
/** Decisions on an artisan application are stored under account_approved / account_suspended; the
 *  payload says which decision it was. A request for changes or a refusal is not a suspension. */
const APPLICATION_DECISIONS: Record<string, { label: string; icon: string }> = {
  approve: { label: "Candidature approuvée", icon: "badge" },
  request_changes: { label: "Candidature à corriger", icon: "badge" },
  reject: { label: "Candidature refusée", icon: "close" },
  reopen: { label: "Candidature rouverte", icon: "badge" },
  suspend: { label: "Compte professionnel suspendu", icon: "lock" },
  reinstate: { label: "Compte professionnel réactivé", icon: "badge" },
};
export function notificationDecision(n: LabelledNotification) {
  const payload = n.payload;
  if (!payload || (n.kind !== "account_approved" && n.kind !== "account_suspended") || typeof payload.application_decision !== "string") return null;
  const key = payload.reopened === true ? "reopen" : payload.definitive === true ? "reject" : payload.application_decision;
  return Object.hasOwn(APPLICATION_DECISIONS, key) ? APPLICATION_DECISIONS[key] : null;
}
const SUBJECT_LABELS: Record<string, { kind: NotificationKind; label: string }> = {
  team_invitation: { kind: "team_updated", label: "Invitation d’équipe" },
  team_assigned: { kind: "team_updated", label: "Mission affectée par l’équipe" },
  team_unassigned: { kind: "team_updated", label: "Mission retirée par l’équipe" },
  review_received: { kind: "review_updated", label: "Avis client reçu" },
  review_contested: { kind: "review_updated", label: "Avis contesté" },
  contestation_decided: { kind: "review_updated", label: "Décision sur une contestation d’avis" },
  review_restored: { kind: "review_updated", label: "Avis de nouveau publié" },
  warranty_requested: { kind: "warranty_updated", label: "Nouvelle demande de garantie" },
  warranty_answered: { kind: "warranty_updated", label: "Réponse à une demande de garantie" },
  invoice_issued: { kind: "payment_confirmed", label: "Facture disponible" },
  message_reported: { kind: "support_status_changed", label: "Message signalé" },
  user_blocked: { kind: "support_status_changed", label: "Personne bloquée dans les messages" },
  payment_dispute: { kind: "payment_confirmed", label: "Réclamation sur un règlement" },
};
const PAYMENT_NOTICE_LABELS: Record<string, string> = {
  payout_account_required: "Compte de versement à terminer",
  hold_settlement_due: "Règlement à valider",
  hold_settlement_reminder: "Règlement à valider",
};
export function notificationLabel(n: LabelledNotification): string {
  const payload = n.payload;
  const decision = notificationDecision(n);
  if (decision) return decision.label;
  if (payload && payload.subject === "quote_amendment" && typeof payload.event === "string" && Object.hasOwn(AMENDMENT_EVENT_LABELS, payload.event)) return AMENDMENT_EVENT_LABELS[payload.event];
  // ENT-12 — the artisan is told that the client organisation did not approve the quote: stored under
  // approval_decided, labelled for what it means to its recipient.
  if (payload && payload.subject === "quote_not_approved" && n.kind === "approval_decided") return "Devis non approuvé par le client";
  // Team, review, warranty and invoice events share a kind; the subject says which event it is.
  if (payload && typeof payload.subject === "string" && Object.hasOwn(SUBJECT_LABELS, payload.subject) && SUBJECT_LABELS[payload.subject].kind === n.kind) return SUBJECT_LABELS[payload.subject].label;
  // Payment notices sent by the platform share the stored kind of a reminder the person programmed.
  if (payload && n.kind === "payment_reminder" && typeof payload.reason === "string" && Object.hasOwn(PAYMENT_NOTICE_LABELS, payload.reason)) return PAYMENT_NOTICE_LABELS[payload.reason];
  return Object.hasOwn(KIND_LABELS, n.kind) ? KIND_LABELS[n.kind as NotificationKind] : "Notification";
}
