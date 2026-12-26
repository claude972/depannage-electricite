import { createTransport } from "nodemailer";
import { z } from "zod";

/** Invitations par e-mail. Mêmes réglages SMTP_* que les e-mails de compte ; sans eux, rien n'est envoyé
 * et l'invitant transmet le lien lui-même. Un échec d'envoi n'annule jamais l'invitation enregistrée. */
type Environment = Readonly<Record<string, string | undefined>>;
export type Message = { to: string; subject: string; text: string };
export type Sender = (message: Message) => Promise<boolean>;
export type Delivery = "email_sent" | "manual_share";

const address = z.email().max(254);
export function smtpConfiguration(env: Environment) {
  const port = Number(env.SMTP_PORT || 587);
  if (!env.SMTP_HOST || !address.safeParse(env.SMTP_EXPEDITEUR).success || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASS)) return null;
  return { host: env.SMTP_HOST, port, user: env.SMTP_USER, pass: env.SMTP_PASS, from: env.SMTP_EXPEDITEUR! };
}

export type SmtpConfiguration = NonNullable<ReturnType<typeof smtpConfiguration>>;

export function smtpTransport(config: SmtpConfiguration) {
  return createTransport({
    host: config.host, port: config.port, secure: config.port === 465,
    // Un mot de passe ne part jamais en clair.
    requireTLS: Boolean(config.user) && config.port !== 465,
    ...(config.user ? { auth: { user: config.user, pass: config.pass } } : {}),
    connectionTimeout: 6000, greetingTimeout: 6000, socketTimeout: 8000,
  });
}

/** Connexion et mot de passe seulement, aucun e-mail. Rend null si tout va bien, sinon la raison en français. */
export async function smtpProblem(config: SmtpConfiguration): Promise<string | null> {
  const transport = smtpTransport(config);
  try {
    await transport.verify();
    return null;
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === "EAUTH" ? "le mot de passe du compte d’envoi est refusé" : "le serveur d’envoi ne répond pas correctement";
  } finally { transport.close(); }
}

export function smtpSender(env: Environment): Sender | null {
  const config = smtpConfiguration(env);
  if (!config) return null;
  return async (message) => {
    const transport = smtpTransport(config);
    try {
      const sent = await transport.sendMail({ from: { name: "DomDépannage", address: config.from }, ...message });
      return sent.accepted.length === 1;
    } catch {
      return false; // Ni l'adresse ni la réponse du fournisseur ne sont journalisées.
    } finally { transport.close(); }
  };
}

/** Un nom libre ne doit pas servir à glisser un lien ou une consigne dans un e-mail signé DomDépannage. */
export function safeName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const value = name.trim().replace(/\s+/g, " ");
  return /^[\p{L}\p{N} '’&(),.-]{1,80}$/u.test(value) && !/\p{L}\.\p{L}{2}|www/iu.test(value) ? value : null;
}

const day = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { dateStyle: "long", timeZone: "America/Martinique" });
const end = "Si vous n’attendiez pas cette invitation, ignorez cet e-mail.\n\nDomDépannage";

export function organizationMessage(input: { to: string; organization: unknown; url: string; expiresAt: string }): Message {
  const name = safeName(input.organization);
  return {
    to: input.to,
    subject: "Invitation à rejoindre un espace entreprise",
    text: `Bonjour,\n\nVous êtes invité à rejoindre ${name ? `l’espace entreprise « ${name} »` : "un espace entreprise"} sur DomDépannage.\n\nPour accepter, ouvrez ce lien et connectez-vous avec cette adresse e-mail :\n${input.url}\n\nLe lien expire le ${day(input.expiresAt)}.\n\n${end}`,
  };
}
export function teamMessage(input: { to: string; origin: string; expiresAt: string }): Message {
  return {
    to: input.to,
    subject: "Invitation à rejoindre une équipe d’artisan",
    text: `Bonjour,\n\nUn artisan vous invite à rejoindre son équipe sur DomDépannage.\n\nPour répondre, ouvrez ce lien et connectez-vous, ou créez un compte, avec cette adresse e-mail :\n${input.origin}/#auth/team\n\nVous retrouverez aussi l’invitation dans « Missions » avec un compte artisan, dans « Paramètres du compte » avec un compte particulier.\n\nElle expire le ${day(input.expiresAt)}.\n\n${end}`,
  };
}

const HOUR = 3600_000, PER_HOUR = 20;
const sentBy = new Map<string, number[]>();
/** Au plus 20 e-mails d'invitation par compte et par heure : au-delà, l'invitation reste à transmettre soi-même. */
export function allowed(userId: string, now = Date.now()): boolean {
  if (sentBy.size > 5000) for (const [id, times] of sentBy) if (times.every((t) => now - t >= HOUR)) sentBy.delete(id);
  const recent = (sentBy.get(userId) ?? []).filter((t) => now - t < HOUR);
  if (recent.length >= PER_HOUR) return false;
  sentBy.set(userId, [...recent, now]);
  return true;
}

export async function deliver(userId: string, message: Message, sender: Sender | null = smtpSender(process.env)): Promise<Delivery> {
  if (!sender || !allowed(userId)) return "manual_share";
  return (await sender(message).catch(() => false)) ? "email_sent" : "manual_share";
}
