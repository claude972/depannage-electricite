import test from "node:test";
import assert from "node:assert/strict";
import { smtpProblem, smtpConfiguration, teamMessage } from "../lib/features/email/invitation";
import { handleEmailDispatch } from "../lib/features/notifications/external-delivery/resend";
import { notificationEmail, smtpNotificationConfiguration } from "../lib/features/notifications/external-delivery/smtp";
import type { RpcClient } from "../lib/features/notifications/external-delivery/worker";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { invitationNotice, loginLanding } from "../components/app/session";
import { fakeServerHelpers, loadModule } from "./documents/harness";
import { fakeSmtp } from "./smtp-server";

const id = "11111111-1111-4111-8111-111111111111", lease = "22222222-2222-4222-8222-222222222222";
const recipient = "33333333-3333-4333-8333-333333333333", dossier = "55555555-5555-4555-8555-555555555555";
const secret = "x".repeat(32);
const env = { SMTP_HOST: "127.0.0.1", SMTP_PORT: "1", SMTP_EXPEDITEUR: "envoi@exemple.test", NOTIFICATION_DELIVERY_SECRET: secret, NEXT_PUBLIC_APP_URL: "https://site.exemple.test" };
const event = { kind: "quote_received", intervention_id: dossier, support_ticket_id: null, subject: null, event: null };
const post = () => new Request("https://site.exemple.test/api/internal/notifications/email", { method: "POST", headers: { authorization: `Bearer ${secret}` } });
const noFetch: typeof fetch = async () => assert.fail("aucun appel à un autre fournisseur");

function queue(options: { items?: number; allowance?: number; authorized?: unknown } = {}) {
  let left = options.items ?? 1;
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const db: RpcClient = { async rpc(name, args) {
    calls.push({ name, args });
    if (name === "smtp_notification_allowance") return { data: options.allowance ?? 40, error: null };
    if (name === "claim_external_notification") return { data: left-- > 0 ? { id, lease_token: lease } : null, error: null };
    if (name === "begin_external_notification") return { data: { id, recipient_id: recipient, channel: "email", provider: "smtp", idempotency_key: `notification:${id}` }, error: null };
    if (name === "authorize_smtp_notification") return { data: "authorized" in options ? options.authorized : { address: "client@exemple.test", ...event }, error: null };
    assert.equal(name, "finish_external_notification");
    return { data: true, error: null };
  } };
  return { db, calls, outcomes: () => calls.filter((c) => c.name === "finish_external_notification").map((c) => c.args.p_outcome), claims: () => calls.filter((c) => c.name === "claim_external_notification").length };
}

test("réglages : le compte d’envoi du serveur suffit ; sans lui ou avec un autre choix, rien", () => {
  assert.deepEqual(smtpNotificationConfiguration(env)?.origin, "https://site.exemple.test");
  assert.deepEqual([smtpNotificationConfiguration(env)!.perHour, smtpNotificationConfiguration(env)!.perDay], [40, 300]);
  assert.equal(smtpNotificationConfiguration({ ...env, NOTIFICATIONS_EMAIL_MAX_JOUR: "120" })!.perDay, 120);
  assert.equal(smtpNotificationConfiguration({ ...env, NOTIFICATIONS_EMAIL_MAX_JOUR: "-5" })!.perDay, 300);
  assert.ok(smtpNotificationConfiguration({ ...env, NOTIFICATIONS_EMAIL_PROVIDER: "smtp" }));
  for (const bad of [{ SMTP_HOST: "" }, { NOTIFICATIONS_EMAIL_PROVIDER: "resend" }, { NOTIFICATION_DELIVERY_SECRET: "court" }, { NEXT_PUBLIC_APP_URL: "http://site.exemple.test" }, { NEXT_PUBLIC_APP_URL: "" }])
    assert.equal(smtpNotificationConfiguration({ ...env, ...bad }), null, JSON.stringify(bad));
});

test("contenu : événement et liens seulement", () => {
  const mail = notificationEmail(event, "https://site.exemple.test");
  assert.equal(mail.subject, "DomDépannage : Devis reçu");
  assert.match(mail.text, new RegExp(`https://site\\.exemple\\.test/#detail/${dossier}\\n`));
  assert.match(mail.text, /https:\/\/site\.exemple\.test\/#notifications\/preferences/);
  assert.match(notificationEmail({ ...event, kind: "mission_offered" }, "https://s.test").text, /#missions\n/);
  assert.match(notificationEmail({ ...event, kind: "support_replied", intervention_id: null, support_ticket_id: dossier }, "https://s.test").text, new RegExp(`#support/${dossier}\\n`));
  assert.match(notificationEmail({ ...event, subject: "quote_amendment", event: "proposed" }, "https://s.test").subject, /Avenant proposé/);
  assert.doesNotMatch(notificationEmail({ ...event, kind: "account_suspended", intervention_id: null }, "https://s.test").text, /suspendu/);
});

test("envoi réel par un serveur SMTP : e-mail reçu, résultat confirmé, puis plus rien", async () => {
  const smtp = await fakeSmtp();
  try {
    const q = queue();
    const response = await handleEmailDispatch(post(), { ...env, SMTP_PORT: String(smtp.port) }, () => q.db, noFetch);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { processed: 1, accepted: 1, uncertain: 0, skipped: 0, unconfirmed: 0 });
    assert.equal(smtp.mails.length, 1);
    const [headers, ...parts] = smtp.mails[0].split("\r\n\r\n"), body = parts.join("\r\n\r\n");
    assert.match(headers, /^To: client@exemple\.test$/m);
    assert.match(headers, /envoi@exemple\.test/);
    assert.match(headers, /^List-Unsubscribe: <https:\/\/site\.exemple\.test\/#notifications\/preferences>/m);
    assert.match(headers, new RegExp(`notification-${id}@site\\.exemple\\.test`));
    assert.match((/base64/i.test(headers) ? Buffer.from(body, "base64").toString() : body.replace(/=\r\n/g, "")).replace(/=3D/g, "="), /#detail\/55555555-5555-4555-8555-555555555555/);
    assert.deepEqual(q.calls.find((c) => c.name === "claim_external_notification")!.args, { p_channel: "email", p_provider: "smtp", p_idempotent: false });
    assert.deepEqual(q.outcomes(), ["accepted"]);
  } finally { await smtp.close(); }
});

test("refus et pannes : reprise seulement quand rien n’est parti, jamais après un doute", async () => {
  const smtp = await fakeSmtp();
  const settings = { ...env, SMTP_PORT: String(smtp.port) };
  try {
    for (const [mail, data, expected] of [
      ["421 4.7.0 Patientez", "250 OK", "retryable"],
      ["250 OK", "451 4.3.0 Patientez", "retryable"],
      ["550 5.4.5 Quota atteint", "250 OK", "retryable"],
      ["250 OK", "554 5.7.1 Refus", "failed"],
      ["250 OK", null, "uncertain"], // coupure après la remise du message
    ] as const) {
      smtp.mail = mail; smtp.data = data;
      const q = queue();
      await handleEmailDispatch(post(), settings, () => q.db, noFetch);
      assert.deepEqual(q.outcomes(), [expected], `${mail} / ${data}`);
    }
    // Adresse retirée ou préférence coupée juste avant l'envoi : aucun message.
    smtp.mail = smtp.data = "250 OK"; const before = smtp.mails.length;
    const refused = queue({ authorized: null });
    await handleEmailDispatch(post(), settings, () => refused.db, noFetch);
    assert.deepEqual([refused.outcomes(), smtp.mails.length], [["failed"], before]);
    // Limite atteinte : ni réservation, ni connexion.
    const sessions = smtp.sessions, limited = queue({ allowance: 0 });
    assert.equal((await (await handleEmailDispatch(post(), settings, () => limited.db, noFetch)).json()).limited, true);
    assert.deepEqual([limited.claims(), smtp.sessions], [0, sessions]);
    const two = queue({ items: 5, allowance: 2 });
    assert.equal((await (await handleEmailDispatch(post(), settings, () => two.db, noFetch)).json()).accepted, 2);
  } finally { await smtp.close(); }
  // Serveur d'envoi éteint : la file n'est pas touchée.
  const down = queue();
  assert.equal((await handleEmailDispatch(post(), settings, () => down.db, noFetch)).status, 503);
  assert.equal(down.claims(), 0);
  assert.match((await smtpProblem(smtpConfiguration(settings)!))!, /ne répond pas/);
  assert.equal((await handleEmailDispatch(post(), { ...settings, SMTP_HOST: "" }, () => down.db, noFetch)).status, 503);
});

test("invitation d’équipe : lien vers le bon écran selon le compte", () => {
  const text = teamMessage({ to: "b@exemple.test", origin: "https://site.test", expiresAt: "2026-12-31T12:00:00Z" }).text;
  assert.match(text, /https:\/\/site\.test\/#auth\/team\n/);
  assert.doesNotMatch(text, /dans votre profil/);
  assert.deepEqual(loginLanding("#auth/team", null, "artisan"), { view: "missions", param: "" });
  assert.deepEqual(loginLanding("#auth/team", null, "client"), { view: "profile", param: "parametres" });
  assert.deepEqual(loginLanding("#auth/team", null, "manager"), { view: "overview", param: "" });
});

test("invitation d’entreprise : le message dit si un e-mail est vraiment parti", () => {
  assert.match(invitationNotice("email_sent"), /e-mail avec le lien vient de partir/);
  for (const none of ["manual_share", undefined] as const) {
    assert.match(invitationNotice(none), /Aucun e-mail n’est parti/);
    assert.doesNotMatch(invitationNotice(none), /vient de partir/);
  }
});

test("serveur : le site reçoit les réglages d’envoi et courriels.sh ouvre les notifications", () => {
  const read = (name: string) => readFileSync(new URL(`../serveur/${name}`, import.meta.url), "utf8");
  const compose = read("compose.yaml"), site = compose.slice(compose.indexOf("\n  site:"), compose.indexOf("\n  base:"));
  for (const name of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_EXPEDITEUR", "NOTIFICATION_DELIVERY_SECRET", "NOTIFICATIONS_EMAIL_MAX_HEURE", "NOTIFICATIONS_EMAIL_MAX_JOUR"])
    assert.match(site, new RegExp(`^      ${name}: \\$\\{${name}`, "m"), name);
  assert.match(site, /NEXT_PUBLIC_APP_URL: https:\/\/\$\{HOTE_SITE\}/);
  // Une valeur écrite ici, même vide, l'emporterait sur secrets-site.env (choix de Resend).
  assert.doesNotMatch(site, /NOTIFICATIONS_EMAIL_PROVIDER/);
  // Sans réglage, les valeurs du site sont vides ou celles par défaut : rien ne part.
  const unset = Object.fromEntries([...site.matchAll(/^      ([A-Z_]+): \$\{\1:-([^}]*)\}$/gm)].map((m) => [m[1], m[2]]));
  assert.equal(smtpNotificationConfiguration({ ...env, ...unset }), null);
  assert.deepEqual([unset.NOTIFICATIONS_EMAIL_MAX_HEURE, unset.NOTIFICATIONS_EMAIL_MAX_JOUR], ["40", "300"]);
  const mail = read("courriels.sh"), open = read("notifications.sh");
  assert.ok(mail.indexOf("dc up -d --no-build --wait comptes site") < mail.indexOf('"$ICI/notifications.sh"'), "le site redémarre avec le compte d’envoi avant l’essai");
  assert.ok(mail.indexOf("SMTP_HOST=%s") > 0);
  assert.match(open, /base\/envois\.sql/);
  assert.ok((open.match(/\{ fermer; erreur /g) ?? []).length >= 3, "un essai raté referme l’envoi");
  for (const script of ["courriels.sh", "notifications.sh", "schema.sh"]) execFileSync("bash", ["-n", new URL(`../serveur/${script}`, import.meta.url).pathname]);
});

test("écrans : Membres, préférences et Exploitation disent l’état réel de l’envoi", async () => {
  const smtp = await fakeSmtp();
  let open = true, settings: Record<string, string> = {};
  const overview = { permissions: { can_manage: true, automated_invitation_email: false } };
  const row = (data: unknown) => { const q: Record<string, unknown> = {}; for (const k of ["select", "eq", "not", "in", "order"]) q[k] = () => q; return Object.assign(q, { single: async () => ({ data, error: null }), maybeSingle: async () => ({ data: null, error: null }), limit: async () => ({ data: [], error: null }), then: (ok: (v: unknown) => void) => ok({ data: null, error: null }) }); };
  const db = {
    from: () => row({ role: "admin" }),
    rpc: async (name: string) => name === "organization_member_overview" ? { data: structuredClone(overview), error: null } : name === "is_admin" ? { data: true, error: null } : name === "external_notification_dispatch_enabled" ? { data: open, error: null } : { data: null, error: null },
    storage: { getBucket: async () => ({ data: { public: false }, error: null }) },
    auth: { admin: { listUsers: async () => ({ data: {}, error: null }) } },
  };
  const helpers = { ...fakeServerHelpers({ db }), authenticatedClient: async () => ({ db, user: { id: recipient, email: "a@exemple.test", email_confirmed_at: "2026-01-01" } }), adminClient: () => db };
  const get = async (path: string, url: string) => (await (loadModule(path, { "@/lib/supabase/server": helpers }, settings).GET as (r: Request) => Promise<Response>)(new Request(`https://site.exemple.test${url}`))).json();
  const members = () => get("app/api/organizations/route.ts", `/api/organizations?organization_id=${dossier}`);
  const preferences = () => get("app/api/notifications/preferences/route.ts", "/api/notifications/preferences");
  const status = async () => { const body = await get("app/api/admin/operations-status/route.ts", "/api/admin/operations-status"); return ["email", "outbound"].map((key) => body.checks.find((c: { key: string }) => c.key === key)); };
  try {
    assert.equal((await members()).permissions.automated_invitation_email, false);
    assert.equal((await preferences()).channels.email, "unavailable");
    assert.deepEqual((await status()).map((c) => c.state), ["not_configured", "not_configured"]);
    settings = { ...env, SMTP_PORT: String(smtp.port) };
    assert.equal((await members()).permissions.automated_invitation_email, true);
    const view = await preferences();
    assert.equal(view.channels.email, "available");
    assert.doesNotMatch(view.channels_note, /Aucun/);
    assert.deepEqual((await status()).map((c) => c.state), ["ok", "ok"]);
    open = false;
    assert.equal((await preferences()).channels.email, "unavailable");
    const [email, outbound] = await status();
    assert.deepEqual([email.state, outbound.state], ["ok", "not_configured"]);
    assert.match(outbound.detail, /fermé/);
    assert.equal(smtp.mails.length, 0); // l'écran d'exploitation n'envoie rien
  } finally { await smtp.close(); }
});
