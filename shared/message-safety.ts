// Report a message, block a person: words and contract shared by the website and the mobile app.
export const MESSAGE_SAFETY_PATH = "/api/messages/safety";
/** Same list as the check constraint of public.message_reports (20261226194001). */
export const REPORT_REASONS = ["insult", "harassment", "hate", "sexual", "fraud", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  insult: "Insultes ou menaces",
  harassment: "Harcèlement",
  hate: "Propos haineux ou discriminatoires",
  sexual: "Contenu sexuel ou choquant",
  fraud: "Arnaque ou demande d’argent suspecte",
  other: "Autre motif",
};
/** Section of the « Mentions légales » page (USAGE_RULES in components/role/public-lists.ts). */
export const USAGE_RULES_PATH = "/mentions-legales#regles-utilisation";
/** What everyone reads instead of a removed message: public.message_removed_text() (20261226201001).
 *  The database replaces the text itself; the screens only stop offering to report it. */
export const MESSAGE_REMOVED_TEXT = "Message retiré par l’équipe DomDépannage";
export const messageRemoved = (message: { body?: string | null }) => message.body === MESSAGE_REMOVED_TEXT;
/** payload.subject of the notifications sent to the administration for a report or a block. */
export const MESSAGE_SAFETY_SUBJECTS: readonly unknown[] = ["message_reported", "user_blocked"];
export type MessageSafety = {
  /** Someone of the dossier no longer accepts the viewer's messages. */
  writing_blocked: boolean;
  /** Messages of this dossier already reported by the viewer. */
  reported_messages: string[];
  /** Other authors of the conversation (never the administration): only their messages are reported. */
  authors: { user_id: string; can_block: boolean }[];
  /** Every person the viewer has blocked, in any dossier. */
  blocked: { user_id: string; name: string; blocked_at: string }[];
};
export const SAFETY_COPY = {
  open: "Signaler ou bloquer",
  report: "Signaler ce message",
  reason: "Motif",
  choose: "Choisissez un motif",
  details: "Précisions (facultatif)",
  detailsRequired: "Précisez le motif",
  reportNote: "Votre signalement est transmis à l’équipe de DomDépannage avec le texte de ce message. La personne qui l’a écrit n’est pas prévenue.",
  send: "Envoyer le signalement",
  sending: "Envoi…",
  reported: "Message signalé",
  reportDone: "Signalement envoyé. Vous le retrouvez dans vos demandes d’assistance.",
  block: "Bloquer cette personne",
  blockConfirm: "Cette personne ne pourra plus vous écrire de message, dans ce dossier comme dans vos autres dossiers communs. Le dossier continue et l’assistance est informée. Vous pourrez la débloquer quand vous voulez.",
  blockAccept: "Bloquer",
  blockDone: "Personne bloquée. Elle ne peut plus vous écrire de message.",
  blockedTitle: "Personnes bloquées",
  blockedNote: "Ces personnes ne peuvent plus vous écrire de message. Vos dossiers continuent.",
  unblock: "Débloquer",
  cancel: "Annuler",
  writingBlocked: "Vous ne pouvez plus écrire de message dans ce dossier : la personne qui les reçoit a bloqué vos messages. Le dossier continue. Pour toute question, écrivez à l’assistance.",
  unavailable: "Le signalement et le blocage ne sont pas disponibles pour le moment.",
  retry: "Réessayer",
  draftKept: "Votre message n’est pas parti. Son texte est conservé ici : vous pouvez le copier.",
  draftLabel: "Texte non envoyé",
  draftCopy: "Copier mon texte",
  draftCopied: "Texte copié.",
  draftCopyFailed: "La copie n’a pas fonctionné. Le texte est sélectionné : copiez-le avec votre clavier ou le menu de votre téléphone.",
  rule: "Les messages insultants, haineux, sexuels ou frauduleux sont interdits.",
  ruleLink: "Règles d’utilisation",
} as const;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Null for anything unusable: the screen then offers no action rather than a wrong one. */
export function parseMessageSafety(raw: unknown): MessageSafety | null {
  if (!isObject(raw) || typeof raw.writing_blocked !== "boolean" || !Array.isArray(raw.reported_messages) || !Array.isArray(raw.authors) || !Array.isArray(raw.blocked)) return null;
  if (!raw.reported_messages.every((id) => typeof id === "string")) return null;
  if (!raw.authors.every((a) => isObject(a) && typeof a.user_id === "string" && typeof a.can_block === "boolean")) return null;
  if (!raw.blocked.every((b) => isObject(b) && typeof b.user_id === "string" && typeof b.name === "string" && typeof b.blocked_at === "string")) return null;
  return raw as MessageSafety;
}
/** What may be offered on one message. */
export function messageOffers(safety: MessageSafety | null, message: { id: string; author_id: string; body?: string | null }): { report: boolean; block: boolean; reported: boolean } {
  const author = safety?.authors.find((a) => a.user_id === message.author_id);
  const reported = Boolean(safety?.reported_messages.includes(message.id));
  return { report: Boolean(author) && !reported && !messageRemoved(message), block: Boolean(author?.can_block), reported };
}
