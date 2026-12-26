import assert from "node:assert/strict";
import test from "node:test";
import { allowed, deliver, organizationMessage, safeName, smtpConfiguration, teamMessage } from "../lib/features/email/invitation";

const env = { SMTP_HOST: "smtp.exemple.test", SMTP_PORT: "587", SMTP_USER: "a@exemple.test", SMTP_PASS: "secret-essai", SMTP_EXPEDITEUR: "a@exemple.test" };
test("réglages : incomplets ou invalides ⇒ aucun envoi", () => {
  assert.equal(smtpConfiguration(env)?.port, 587);
  for (const bad of [{ SMTP_HOST: "" }, { SMTP_EXPEDITEUR: "x" }, { SMTP_PASS: "" }, { SMTP_USER: "" }, { SMTP_PORT: "abc" }]) assert.equal(smtpConfiguration({ ...env, ...bad }), null);
});
test("nom libre : ni lien ni saut de ligne dans un e-mail signé DomDépannage", () => {
  assert.equal(safeName(" Hôtel  de l’Anse & Cie, S.A.R.L. "), "Hôtel de l’Anse & Cie, S.A.R.L.");
  for (const bad of ["Gagnez sur evil.com", "http://x", "www evil", "a\u0000b", "x".repeat(81), "", null]) assert.equal(safeName(bad), null);
  assert.equal(safeName("Un\nDeux"), "Un Deux");
});
test("messages : lien exact, date de Martinique, nom douteux omis", () => {
  const m = organizationMessage({ to: "b@exemple.test", organization: "voir evil.com", url: "https://site.test/#join-organization/abc", expiresAt: "2026-12-31T02:00:00Z" });
  assert.match(m.text, /https:\/\/site\.test\/#join-organization\/abc/); assert.match(m.text, /30 décembre 2026/); assert.doesNotMatch(m.text, /evil/);
  assert.match(teamMessage({ to: "b@exemple.test", origin: "https://site.test", expiresAt: "2026-12-31T12:00:00Z" }).text, /https:\/\/site\.test\/#auth\/team/);
});
test("envoi : échec ou absence de réglage ⇒ lien à transmettre ; au plus 20 par heure", async () => {
  const m = { to: "b@exemple.test", subject: "s", text: "t" };
  assert.equal(await deliver("u1", m, null), "manual_share");
  assert.equal(await deliver("u1", m, async () => { throw Error("panne"); }), "manual_share");
  assert.equal(await deliver("u1", m, async () => true), "email_sent");
  for (let i = 0; i < 20; i++) assert.equal(allowed("u2", 1000), true);
  assert.equal(allowed("u2", 1000), false); assert.equal(allowed("u2", 1000 + 3600_000), true);
});
