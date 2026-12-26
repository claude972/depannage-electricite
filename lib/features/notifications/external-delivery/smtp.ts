import { z } from "zod";
import { smtpConfiguration, smtpProblem, smtpTransport, type SmtpConfiguration } from "../../email/invitation";
import { notificationLabel } from "../kinds";
import { MESSAGE_SAFETY_SUBJECTS } from "../../../../shared/message-safety";
import type { NotificationKind } from "../types";
import { processExternalNotifications, type IdempotentAdapter, type Outcome, type RpcClient } from "./worker";

/** Notifications par e-mail avec le compte d'envoi du serveur (SMTP_*), sans autre fournisseur. */
type Environment = Readonly<Record<string, string | undefined>>;
export type SmtpNotifications = { smtp: SmtpConfiguration; origin: string; perHour: number; perDay: number };

const limit = (value: string | undefined, fallback: number) => (/^[1-9]\d{0,4}$/.test(value ?? "") ? Number(value) : fallback);

/** Actif dès que SMTP_* est réglé, sauf autre valeur dans NOTIFICATIONS_EMAIL_PROVIDER. Rien ne part tant que la
 * porte de la base est fermée. Les limites laissent de la place aux e-mails de compte dans le quota d'une boîte Gmail. */
export function smtpNotificationConfiguration(env: Environment): SmtpNotifications | null {
  const smtp = smtpConfiguration(env);
  if (!smtp || (env.NOTIFICATIONS_EMAIL_PROVIDER || "smtp") !== "smtp" || !/^[A-Za-z0-9_-]{32,256}$/.test(env.NOTIFICATION_DELIVERY_SECRET ?? "")) return null;
  try {
    const site = new URL(env.NEXT_PUBLIC_APP_URL ?? "");
    if (site.protocol !== "https:" || site.href !== `${site.origin}/` || site.username || site.password) return null;
    return { smtp, origin: site.origin, perHour: limit(env.NOTIFICATIONS_EMAIL_MAX_HEURE, 40), perDay: limit(env.NOTIFICATIONS_EMAIL_MAX_JOUR, 300) };
  } catch { return null; }
}

const authorized = z.object({
  address: z.email().max(254), kind: z.string(), intervention_id: z.uuid().nullable(), support_ticket_id: z.uuid().nullable(),
  subject: z.string().nullable(), event: z.string().nullable(),
});
type Authorized = z.infer<typeof authorized>;

// Phrases adressées au destinataire ; les autres événements gardent leur libellé de l'application.
const EVENTS: Partial<Record<NotificationKind, string>> = {
  mission_assigned: "Un électricien est attribué à votre demande",
  mission_received: "Une mission vous est attribuée",
  mission_reassigned: "Changement sur l’une de vos missions",
  account_suspended: "Information sur votre compte professionnel",
  membership_removed: "Information sur votre accès à une organisation",
};

/** Seulement le type d'événement et un lien : ni nom, ni adresse, ni montant, ni texte du dossier. */
export function notificationEmail(event: Omit<Authorized, "address">, origin: string) {
  const kind = event.kind as NotificationKind;
  const label = EVENTS[kind] ?? notificationLabel({ kind, payload: { subject: event.subject, event: event.event } });
  const target = kind === "mission_offered" ? "missions"
    : event.intervention_id ? `detail/${event.intervention_id}`
      // The administration reads the request in the assistance queue, never in its own requests.
      : event.support_ticket_id && MESSAGE_SAFETY_SUBJECTS.includes(event.subject) ? `support-queue/${event.support_ticket_id}`
      : event.support_ticket_id ? `support/${event.support_ticket_id}` : "notifications";
  const preferences = `${origin}/#notifications/preferences`;
  return {
    subject: `DomDépannage : ${label}`,
    preferences,
    text: `Bonjour,\n\nDu nouveau dans votre espace DomDépannage : ${label}.\n\nPour le voir, ouvrez ce lien et connectez-vous :\n${origin}/#${target}\n\nPar discrétion, cet e-mail ne donne aucun détail du dossier.\n\nVous le recevez car vous avez activé les notifications par e-mail. Pour les arrêter ou choisir les événements :\n${preferences}\n\nDomDépannage`,
  };
}

export function smtpAdapter(db: RpcClient, config: SmtpNotifications): IdempotentAdapter {
  return {
    channel: "email",
    provider: "smtp",
    durableIdempotency: "singleSend",
    async send({ deliveryId, leaseToken, signal }): Promise<Outcome> {
      const { data, error } = await db.rpc("authorize_smtp_notification", { p_id: deliveryId, p_lease: leaseToken });
      if (error) return { outcome: "retryable" }; // Aucun envoi n'a commencé.
      const event = authorized.safeParse(data);
      if (!event.success || signal.aborted) return { outcome: "failed" };
      const message = notificationEmail(event.data, config.origin);
      const reference = `<notification-${deliveryId}@${new URL(config.origin).hostname}>`;
      const transport = smtpTransport(config.smtp);
      try {
        await transport.sendMail({
          from: { name: "DomDépannage", address: config.smtp.from }, to: event.data.address, subject: message.subject, text: message.text,
          messageId: reference, headers: { "Auto-Submitted": "auto-generated" }, list: { unsubscribe: { url: message.preferences, comment: "Préférences" } },
        });
        return { outcome: "accepted", reference };
      } catch (failure) {
        // Une réponse claire du serveur d'envoi prouve que rien n'est parti ; tout le reste est un doute, jamais rejoué.
        const { code, responseCode, response } = failure as { code?: string; responseCode?: number; response?: string };
        if (code === "EAUTH") return { outcome: "retryable" };
        if (!responseCode || responseCode < 400 || (code !== "EENVELOPE" && code !== "EMESSAGE")) return { outcome: "uncertain" };
        return { outcome: responseCode < 500 || /\b5\.4\.5\b/.test(response ?? "") ? "retryable" : "failed" }; // 5.4.5 : quota d'envoi atteint.
      } finally { transport.close(); }
    },
  };
}

/** Une panne du compte d'envoi est constatée avant de réserver un e-mail : la file attend, sans perdre d'essai. */
export async function dispatchSmtpNotifications(db: RpcClient, config: SmtpNotifications) {
  const { data, error } = await db.rpc("smtp_notification_allowance", { p_hour: config.perHour, p_day: config.perDay });
  if (error || typeof data !== "number") throw new Error("External notification persistence unavailable");
  if (data < 1) return { processed: 0, accepted: 0, uncertain: 0, skipped: 0, unconfirmed: 0, limited: true };
  if (await smtpProblem(config.smtp)) return null;
  return processExternalNotifications(db, smtpAdapter(db, config), { limit: Math.min(4, data), timeoutMs: 10000 });
}
