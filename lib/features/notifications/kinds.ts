import { NOTIFICATION_KINDS, type NotificationKind } from "./types";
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
function applicationDecision(n: { kind: NotificationKind; payload?: Record<string, unknown> | null }) {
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
  payment_dispute: { kind: "payment_confirmed", label: "Réclamation sur un règlement" },
};
const PAYMENT_NOTICE_LABELS: Record<string, string> = {
  payout_account_required: "Compte de versement à terminer",
  hold_settlement_due: "Règlement à valider",
  hold_settlement_reminder: "Règlement à valider",
};
export function notificationLabel(n: { kind: NotificationKind; payload?: Record<string, unknown> | null }): string {
  const payload = n.payload;
  const decision = applicationDecision(n);
  if (decision) return decision.label;
  if (payload && payload.subject === "quote_amendment" && typeof payload.event === "string" && Object.hasOwn(AMENDMENT_EVENT_LABELS, payload.event)) return AMENDMENT_EVENT_LABELS[payload.event];
  // ENT-12 — the artisan is told that the client organisation did not approve the quote: stored under
  // approval_decided, labelled for what it means to its recipient.
  if (payload && payload.subject === "quote_not_approved" && n.kind === "approval_decided") return "Devis non approuvé par le client";
  // Team, review, warranty and invoice events share a kind; the subject says which event it is.
  if (payload && typeof payload.subject === "string" && Object.hasOwn(SUBJECT_LABELS, payload.subject) && SUBJECT_LABELS[payload.subject].kind === n.kind) return SUBJECT_LABELS[payload.subject].label;
  // Payment notices sent by the platform share the stored kind of a reminder the person programmed.
  if (payload && n.kind === "payment_reminder" && typeof payload.reason === "string" && Object.hasOwn(PAYMENT_NOTICE_LABELS, payload.reason)) return PAYMENT_NOTICE_LABELS[payload.reason];
  return KIND_LABELS[n.kind] ?? "Notification";
}
/** Label of a kind in the PREFERENCES list: muting a quote kind also mutes the amendment events
 *  stored under it, so the option says so. */
const PREFERENCE_OVERRIDES: Partial<Record<NotificationKind, string>> = {
  quote_received: "Devis reçu, avenant proposé ou retiré",
  quote_rejected: "Devis ou avenant refusé",
  quote_accepted: "Devis ou avenant accepté",
  approval_decided: "Décision d’approbation interne, ou devis non approuvé par le client",
};
export function preferenceLabel(kind: NotificationKind): string {
  return PREFERENCE_OVERRIDES[kind] ?? KIND_LABELS[kind];
}
export const KIND_ICONS: Record<NotificationKind, string> = {
  mission_assigned: "wrench",
  mission_received: "briefcase",
  mission_reassigned: "briefcase",
  quote_received: "receipt",
  quote_rejected: "receipt",
  quote_accepted: "receipt",
  work_started: "truck",
  work_completed: "check",
  payment_confirmed: "euro",
  payment_reminder: "calendar",
  mission_cancelled: "close",
  appointment_saved: "calendar",
  appointment_reminder: "calendar",
  credential_reminder: "calendar",
  compliance_reminder: "calendar",
  message_received: "message",
  account_approved: "badge",
  account_suspended: "lock",
  approval_requested: "shield",
  approval_decided: "shield",
  support_replied: "help",
  support_status_changed: "help",
  member_joined: "users",
  membership_removed: "users",
  mission_offered: "briefcase",
  warranty_updated: "shield",
  team_updated: "users",
  review_updated: "message",
};
/** Icon of one notification: the kind's icon, except where the payload says what really happened. */
export function notificationIcon(n: { kind: NotificationKind; payload?: Record<string, unknown> | null }): string {
  return applicationDecision(n)?.icon ?? KIND_ICONS[n.kind] ?? "bell";
}

// Kinds a role can actually receive (recipients of public.notify in the migrations). Display filter of
// the preferences list only: stored muted kinds are never rewritten by it. An unknown role (or an
// admin, who may hold any history) sees every kind.
const REQUESTER: NotificationKind[] = ["mission_assigned", "mission_reassigned", "mission_cancelled", "quote_received", "work_started", "work_completed", "payment_confirmed", "payment_reminder", "appointment_saved", "appointment_reminder", "message_received", "support_replied", "support_status_changed", "warranty_updated", "team_updated"];
const ROLE_KINDS: Record<string, NotificationKind[]> = {
  client: REQUESTER,
  manager: [...REQUESTER, "compliance_reminder", "approval_requested", "approval_decided", "member_joined", "membership_removed"],
  artisan: ["mission_offered", "mission_received", "mission_reassigned", "quote_rejected", "quote_accepted", "approval_decided", "payment_confirmed", "mission_cancelled", "appointment_saved", "appointment_reminder", "credential_reminder", "message_received", "account_approved", "account_suspended", "support_replied", "support_status_changed", "warranty_updated", "team_updated", "review_updated"],
};
export function kindsForRole(role: unknown): NotificationKind[] {
  const allowed = typeof role === "string" && Object.hasOwn(ROLE_KINDS, role) ? new Set(ROLE_KINDS[role]) : null;
  return allowed ? NOTIFICATION_KINDS.filter((kind) => allowed.has(kind)) : [...NOTIFICATION_KINDS];
}
