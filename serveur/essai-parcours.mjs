// Déroule un parcours réel, de la demande au devis accepté, par les adresses publiques et le jeton
// de l'application mobile. Lancé par essai-parcours.sh dans le conteneur du site ; données fictives.
import { randomUUID } from "node:crypto";
const { SITE, API, CLE, SUPABASE_SERVICE_ROLE_KEY: SERVICE } = process.env;
const comptes = ["client", "artisan", "admin"].map((role) => ({ role, email: process.env[`${role.toUpperCase()}_EMAIL`], motDePasse: process.env[`${role.toUpperCase()}_MOT_DE_PASSE`] }));
const NOMS = { client: ["Client", "Essai"], artisan: ["Artisan", "Essai"], admin: ["Admin", "Essai"] };
async function appel(url, { attendu = [200, 201], ...options } = {}) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000), ...options, headers: { ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...options.headers } });
  const texte = await r.text(); let corps; try { corps = JSON.parse(texte); } catch { corps = texte.slice(0, 200); }
  if (!attendu.includes(r.status)) throw new Error(`${options.method ?? "GET"} ${new URL(url).pathname} → ${r.status} ${JSON.stringify(corps).slice(0, 300)}`);
  return corps;
}
const ok = (texte) => console.log(`✓ ${texte}`);
const verifier = (condition, texte) => { if (!condition) throw new Error(`Résultat inattendu : ${texte}`); ok(texte); };
const service = (chemin, options = {}) => appel(API + chemin, { ...options, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, ...options.headers } });

// Comptes : créés une seule fois, adresses réservées aux essais (aucun e-mail ne peut partir).
const existants = (await service("/auth/v1/admin/users?per_page=1000")).users;
for (const c of comptes) {
  let u = existants.find((x) => x.email === c.email);
  if (!u) {
    const [first_name, last_name] = NOMS[c.role];
    u = await service("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email: c.email, password: c.motDePasse, email_confirm: true, user_metadata: { first_name, last_name, full_name: `${first_name} ${last_name}`, role: c.role === "artisan" ? "artisan" : "client" } }) });
    if (c.role === "admin") await service(`/rest/v1/profiles?id=eq.${u.id}`, { method: "PATCH", attendu: [204], body: JSON.stringify({ role: "admin" }) });
    ok(`compte ${c.role} créé`);
  }
  c.id = u.id;
  c.jeton = (await appel(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: CLE }, body: JSON.stringify({ email: c.email, password: c.motDePasse }) })).access_token;
  ok(`connexion ${c.role}`);
}
const [client, artisan, admin] = comptes;
const app = (compte, chemin, corps, attendu) => appel(SITE + chemin, { attendu, headers: { Authorization: `Bearer ${compte.jeton}` }, ...(corps ? { method: "POST", body: JSON.stringify(corps) } : {}) });
const rpc = (compte, nom, corps) => appel(`${API}/rest/v1/rpc/${nom}`, { method: "POST", headers: { apikey: CLE, Authorization: `Bearer ${compte.jeton}` }, body: JSON.stringify(corps) });

// Zone validée par le propriétaire (docs/DECISIONS.md, 21 novembre 2026) : Martinique, 97200 à 97299.
const zone = await rpc(admin, "read_coverage_editor", {});
if (!zone.version) {
  await rpc(admin, "write_coverage", { p_command_id: randomUUID(), p_expected_version: 0, p_action: "publish", p_postal_codes: Array.from({ length: 100 }, (_, i) => String(97200 + i)) });
  ok("zone Martinique publiée");
}

let dossier = (await app(artisan, "/api/artisan")).artisan_profile;
if (dossier?.application_status !== "approved") {
  await app(artisan, "/api/artisan", { action: "save_profile", company_name: "Artisan d’essai (fictif)", siret: "00000000000018", legal_status: "Essai", employee_count: 1, address: "Adresse fictive d’essai", postal_codes: ["97200"], categories: ["outage", "panel", "socket", "lighting", "diagnostic"] });
  // Un pixel transparent par pièce de recette, jamais un vrai justificatif.
  const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=", "base64");
  for (const kind of ["registration", "liability", "qualification"]) {
    const body = new FormData();
    body.set("file", new Blob([pixel], { type: "image/png" }), "essai-fictif-" + kind + ".png");
    const { document } = await appel(SITE + "/api/documents", {
      method: "POST", headers: { Authorization: "Bearer " + artisan.jeton }, body, attendu: [201],
    });
    await app(artisan, "/api/artisan", { action: "link_credential", document_id: document.id, kind, expires_on: null });
    ok("pièce fictive jointe : " + kind);
  }
  dossier = (await app(artisan, "/api/artisan", { action: "submit_application" })).artisan_profile;
  ok("candidature artisan soumise");
  await app(admin, "/api/admin/artisans", { user_id: artisan.id, command_id: randomUUID(), action: "approve", expected_version: dossier.application_version });
  ok("candidature approuvée par l’administrateur");
}
const mandat = await app(artisan, "/api/artisan-dues");
verifier(mandat.mandate_active === true, "mandat de test SEPA actif requis avant toute mission");
await app(artisan, "/api/artisan", { action: "set_availability", available: true });

const { intervention } = await app(client, "/api/interventions", { category: "socket", description: "Essai technique : prise qui ne fonctionne plus.", address: "1 rue Fictive", postal_code: "97200", city: "Fort-de-France", urgency: "scheduled", request_id: randomUUID() });
verifier(intervention.status === "requested", "demande créée par le client");
const id = intervention.id;
let offre = await app(artisan, `/api/artisan/missions?id=${id}`);
verifier(offre.items[0]?.id === id && offre.items[0].postal_code === "972**" && !JSON.stringify(offre).includes("rue Fictive"), "offre visible par l’artisan, adresse masquée");
await app(artisan, `/api/interventions/${id}/actions`, { action: "accept_mission" });
ok("mission acceptée par l’artisan");
const validUntil = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
await app(artisan, `/api/interventions/${id}/actions`, { action: "send_quote", valid_until: validUntil, lines: [{ label: "Remplacement d’une prise (essai)", quantity: 1, unit_price_cents: 8000 }], tax_rate: 8.5 });
ok("devis envoyé");
let detail = await app(client, `/api/interventions/${id}`);
const devis = (detail.quotes?.items ?? detail.quotes ?? [])[0];
verifier(devis?.total_cents === 8680 && devis.status === "sent", "devis de 86,80 € lu par le client");
const terms = await service(`/rest/v1/quote_terms?quote_id=eq.${devis.id}&select=valid_until`);
verifier(terms.length === 1 && terms[0].valid_until === validUntil, "validité enregistrée avec le devis");
await app(artisan, `/api/interventions/${id}/actions`, { action: "accept_quote", quote_id: devis.id }, [403, 404, 409]);
ok("l’artisan ne peut pas accepter son propre devis");
await app(client, `/api/interventions/${id}/actions`, { action: "accept_quote", quote_id: devis.id });
detail = await app(client, `/api/interventions/${id}`);
verifier((detail.intervention ?? detail.job)?.status === "accepted", "devis accepté par le client");
const avis = await app(artisan, "/api/notifications");
ok(`notifications artisan lisibles (${(avis.items ?? avis.notifications ?? []).length})`);
await appel(`${SITE}/api/interventions/${id}`, { attendu: [401] });
ok("dossier refusé sans connexion");
console.log(`dossier d’essai ${id}`);
