// Finition du 26 décembre 2026 — dossier de l’artisan, vrai ArtisanSpace monté (live, StrictMode, Chromium 390).
// Aucune route réelle : session et réponses simulées ; les refus restent ceux du serveur.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { serveLiveArtisan } from "./artisan-live-space-harness";

const PW = process.env.QA_PLAYWRIGHT_PATH || path.join(homedir(), ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright");
const CHROMIUM = process.env.QA_CHROMIUM_PATH || path.join(homedir(), "Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell");
const skip = existsSync(path.join(PW, "index.mjs")) && existsSync(CHROMIUM) ? false : "local Playwright/Chromium not found (SKIPPED, never PASS)";
/** 390 px by default; QA_VIEWPORT_WIDTH=320 or 1280 replays the same screens at another width. */
const WIDTH = Number(process.env.QA_VIEWPORT_WIDTH) || 390;
const LONG = "https://cartes.example/" + "abcdefghij".repeat(30);
const Q1 = "e0000000-0000-4000-8000-000000000001", Q2 = "e0000000-0000-4000-8000-000000000002";

/** `job`: overrides of the dossier; `ops`: overrides of GET operations; `more`: extra browser code. */
const setup = (job: object, ops: object, more = "") => `
const J = "d0000000-0000-4000-8000-000000000001";
window.uid = "a0000000-0000-4000-8000-000000000001";
window.view = "mission"; window.param = J;
window.job = { id: J, client_id: "c0000000-0000-4000-8000-000000000001", artisan_id: window.uid, site_id: null, category: "panel", description: "Tableau", address: "3 rue", postal_code: "97200", city: "Fort-de-France", urgency: "scheduled", status: "assigned", estimate_min_cents: 1, estimate_max_cents: 2, created_at: "2026-11-01T10:00:00Z", updated_at: "2026-11-01T10:00:00Z", travel_stage: "planned", ...${JSON.stringify(job)} };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
window.routes = {};
window.respond = async (url) => { for (const [k, v] of Object.entries(window.routes)) if (url.includes(k)) return json(v); return json({ error: "x" }, 503); };
const lim = { limited: false, limit: 100 };
const sentQuote = (id) => ({ id, intervention_id: J, artisan_id: window.uid, lines: [{ label: "Pose", quantity: 1, unit_price_cents: 10000 }], subtotal_cents: 10000, tax_rate: 8.5, tax_cents: 850, total_cents: 10850, status: "sent", created_at: "2026-11-02T10:00:00Z", accepted_at: null });
window.quotes = []; window.operated = []; window.drafts = []; window.terms = []; window.termsFail = false; window.overview = null;
window.serverOps = { participants: [], appointment: null, report: null, history: [], history_limit: 100, travel_stage: "planned", ...${JSON.stringify(ops)} };
const TOKEN = "a".repeat(64);
window.seed = { data: { interventions: [window.job], quotes: window.quotes, payments: [], documents: [], reviews: [], limits: { interventions: lim, quotes: { limited: false, limit: 200 }, sites: lim, organizations: { limited: false, limit: 50 } } }, session: {
  capabilities: new Proxy({}, { get: (_t, k) => (k === "operations" || k === "quoteDraft" ? "available" : "missing") }),
  uploads: [], refreshContext: "g1|artisan||", ensureFresh: async () => ({ kind: "loaded" }),
  features: new Proxy({ quoteDocuments: {
    load: async () => window.overview,
    command: async (body) => { window.terms.push(body); if (window.termsFail) throw new Error("x"); return { action: "set_terms", terms: { quote_id: body.quote_id, valid_until: body.valid_until, validity: "valid", updated_at: "2026-11-02T10:00:00Z" } }; },
    documentHref: () => "#",
  } }, { get: (t, k) => (k in t ? t[k] : k === "demo" ? false : () => new Proxy({}, { get: (_x, m) => (m === "then" ? undefined : async () => ({ status: 503, body: null })) })) }),
  loadOperations: async () => window.serverOps,
  loadQuoteDraft: async () => ({ version: 1, assignment_token: TOKEN, current_quote_id: window.quotes.find((q) => q.status === "sent")?.id ?? null, draft: null }),
  quoteDraftCommand: async (_id, body) => {
    window.drafts.push(body);
    if (body.action === "save") return { ok: true, envelope: { version: 2, assignment_token: TOKEN, current_quote_id: null, draft: { intervention_id: J, artisan_id: window.uid, version: 2, assignment_token: TOKEN, base_quote_id: null, lines: body.lines, tax_rate: body.tax_rate, updated_at: "2026-11-02T10:00:00Z" } } };
    if (window.termsFail) return { ok: false, conflict: false, message: "Date de validité refusée." };
    window.quotes.push(sentQuote("${Q2}")); window.job.status = "quoted"; window.rerender();
    return { ok: true, envelope: { version: 3, assignment_token: TOKEN, current_quote_id: "${Q2}", draft: null, quote_id: "${Q2}" } };
  },
  setNotice: (message) => { window.noticed = message; },
  operate: async (_id, body) => {
    window.operated.push(body);
    if (body.action === "add_report_addendum") window.serverOps = { ...window.serverOps, report_addenda: [...(window.serverOps.report_addenda ?? []), { id: body.command_id, body: body.body, created_at: "2026-12-26T10:00:00Z" }] };
    return true;
  },
} };
${more}
`;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function withPage(code: string, body: (page: any, errors: string[]) => Promise<void>) {
  const { server, url } = await serveLiveArtisan(code);
  const pw = await import(pathToFileURL(path.join(PW, "index.mjs")).href);
  const browser = await pw.chromium.launch({ executablePath: CHROMIUM, headless: true });
  try {
    const page = await (await browser.newContext({ viewport: { width: WIDTH, height: 844 }, locale: "fr-FR" })).newPage();
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(String(e)));
    await page.goto(url);
    try { await body(page, errors); } catch (e) { console.log("BODY:", ((await page.evaluate("document.body.innerText")) as string).slice(0, 1500), errors); throw e; }
    assert.ok(((await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")) as number) <= 0, `aucun défilement de côté à ${WIDTH} px`);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
}

test("cahier.4, p4.9 : dossier urgent ⇒ majoration en un geste ; validité à 30 jours enregistrée à l’envoi", { skip }, async () => {
  await withPage(setup({ urgency: "urgent", description: LONG, address: LONG }, {}), async (page) => {
    const block = page.locator("[data-quote-urgency]");
    await block.waitFor();
    await block.getByRole("button", { name: /Ajouter la majoration/ }).click();
    assert.match(await block.innerText(), /Renseignez d’abord/);
    await page.getByLabel("Prix unitaire HT (€)").first().fill("100");
    await block.getByRole("button", { name: /Ajouter la majoration/ }).click();
    assert.equal(await page.getByLabel("Prix unitaire HT (€)").last().inputValue(), "25");
    await page.getByLabel("Prix unitaire HT (€)").first().fill("200");
    await block.getByRole("button", { name: /Recalculer/ }).click();
    assert.equal(await page.getByLabel("Prix unitaire HT (€)").last().inputValue(), "50");
    await page.locator("[data-tax-rate]").selectOption("8.5");
    const send = page.getByRole("button", { name: "Envoyer le devis au client" });
    const until = await page.locator("[data-quote-valid-until]").inputValue();
    assert.match(until, /^\d{4}-\d{2}-\d{2}$/);
    await page.locator("[data-quote-valid-until]").fill("");
    assert.equal(await send.isDisabled(), true, "jamais d’envoi sans validité");
    await page.locator("[data-quote-valid-until]").fill(until);
    await send.click();
    await page.waitForFunction("window.drafts.length === 2");
    assert.equal(await page.evaluate("window.drafts[1].valid_until"), until);
    assert.deepEqual(await page.evaluate("window.terms"), []);
    const lines = (await page.evaluate("window.drafts[0].lines")) as { label: string; unit_price_cents: number }[];
    assert.deepEqual(lines.map((l) => [l.label, l.unit_price_cents]), [["Déplacement", 20000], ["Majoration d’urgence (+25 %)", 5000]]);
    assert.equal(await page.locator("[data-quote-validity-failed]").count(), 0);
  });
});
test("p4.9 : validité refusée ⇒ le devis reste en brouillon", { skip }, async () => {
  await withPage(setup({}, {}, "window.termsFail = true;"), async (page) => {
    await page.getByLabel("Prix unitaire HT (€)").first().fill("100");
    await page.locator("[data-tax-rate]").selectOption("8.5");
    await page.getByRole("button", { name: "Envoyer le devis au client" }).click();
    await page.getByText("Date de validité refusée.", { exact: false }).first().waitFor();
    assert.equal(await page.evaluate("window.quotes.length"), 0);
    assert.equal(await page.getByLabel("Prix unitaire HT (€)").first().inputValue(), "100");
  });
});
test("p7.6 : devis non approuvé ⇒ prochaine action nette, l’éditeur s’ouvre avec le focus", { skip }, async () => {
  await withPage(setup({ status: "quoted" }, { quote_approval: { quote_id: Q1, state: "rejected" } }, `window.quotes.push(sentQuote("${Q1}"));`), async (page) => {
    const next = page.locator("[data-quote-approval=rejected]");
    await next.waitFor();
    assert.match(await next.innerText(), /Devis non approuvé par le client : envoyez-en un nouveau\./);
    await page.locator("#quote-draft-title").waitFor();
    await next.getByRole("button", { name: "Préparer un nouveau devis" }).click();
    assert.equal(await page.evaluate("document.activeElement.id"), "quote-draft-title");
    // The state belongs to that quote only: once another one is sent, the message leaves by itself.
    await page.evaluate(`window.quotes[0].status = "rejected"; window.quotes.push({ ...window.quotes[0], id: "${Q2}", status: "sent" }); window.rerender();`);
    await next.waitFor({ state: "detached" });
  });
});
test("p4.4 : rendre la mission demande un motif, puis ramène aux missions", { skip }, async () => {
  await withPage(setup({}, {}), async (page) => {
    await page.getByRole("button", { name: "Je ne peux plus assurer cette mission" }).click();
    const panel = page.locator("[data-release-mission]");
    assert.equal(await page.evaluate("document.activeElement.tagName"), "TEXTAREA");
    await panel.getByRole("button", { name: "Rendre la mission" }).click();
    assert.match(await panel.getByRole("alert").innerText(), /Indiquez pourquoi/);
    assert.deepEqual(await page.evaluate("window.operated"), []);
    await panel.getByLabel("Motif").fill(" Véhicule en panne ");
    await panel.getByRole("button", { name: "Rendre la mission" }).click();
    await page.waitForFunction("window.view === 'missions'");
    assert.deepEqual(await page.evaluate("window.operated"), [{ action: "release_mission", reason: "Véhicule en panne" }]);
    // The confirmation survives the change of page (navigating clears the messages).
    assert.match((await page.evaluate("window.noticed")) as string, /^Mission rendue/);
  });
});
test("p4.4 : devis accepté ⇒ la mission ne se rend plus d’ici", { skip }, async () => {
  await withPage(setup({ status: "accepted" }, {}), async (page) => {
    await page.locator("#dossier-next").waitFor();
    assert.equal(await page.locator("[data-release-mission]").count(), 0);
  });
});
const report = { intervention_id: "d0000000-0000-4000-8000-000000000001", summary: "Remplacement du disjoncteur " + LONG, checks: [{ label: "Remise sous tension", result: "pass" }], signature_name: "Jean Artisan", report_revision: "f1000000-0000-4000-8000-000000000002", updated_at: "2026-11-05T10:00:00Z" };
const signed = [{ report_revision: "f1000000-0000-4000-8000-000000000001", signed_at: "2026-11-04T10:00:00Z", signature_name: "Marie Cliente", summary: "Première version", checks: [], declarant: "Jean Artisan" }];
test("p6.1, p6.o1, p6.5 : compte rendu figé, complément daté, garantie et avis masqué lisibles", { skip }, async () => {
  const routes = `
window.routes["/review-follow-up"] = { review: { id: "91000000-0000-4000-8000-000000000001", hidden: true, created_at: "2026-11-06T10:00:00Z", rating: null, body: null, restored_at: null }, contestations: [{ id: "92000000-0000-4000-8000-000000000001", status: "upheld", reason: "Avis d’un autre dossier", created_at: "2026-11-07T10:00:00Z", decided_at: "2026-11-08T10:00:00Z", decision_note: "Avis sans lien avec ce dossier." }] };
window.routes["/api/warranty?"] = { cases: [{ id: "93000000-0000-4000-8000-000000000001", intervention_id: J, client_id: window.job.client_id, description: "Le disjoncteur saute encore", status: "resolved", resolution: "Un artisan reviendra contrôler.", created_at: "2026-11-09T10:00:00Z", updated_at: "2026-11-10T10:00:00Z", terms_version: null }], enabled: true, next_cursor: null, has_active: false, availability: { state: "open", open_until: null, requests_enabled: true } };`;
  await withPage(setup({ status: "paid" }, { report, report_lock: "paid", report_addenda: [], signed_reports: signed }, routes), async (page) => {
    const panel = page.locator("section[aria-labelledby='dossier-report']");
    await panel.locator("[data-report-lock=paid]").waitFor();
    assert.equal(await panel.getByRole("button", { name: "Modifier le compte rendu" }).count(), 0);
    assert.match(await panel.locator("[data-report-signed-version] summary").innerText(), /Version signée par Marie Cliente/);
    await panel.locator("[data-report-addendum-open]").click();
    await panel.getByLabel("Complément au compte rendu").fill("court");
    await panel.getByRole("button", { name: "Ajouter ce complément" }).click();
    assert.match(await panel.getByRole("alert").innerText(), /au moins 10 caractères/);
    await panel.getByLabel("Complément au compte rendu").fill("Joint remplacé lors du second passage.");
    await panel.getByRole("button", { name: "Ajouter ce complément" }).click();
    await panel.locator("[data-report-addenda]").waitFor();
    assert.match(await panel.locator("[data-report-addenda]").innerText(), /Joint remplacé/);
    assert.match(await page.locator("[data-review-outcome=hidden]").innerText(), /Avis masqué, contestation retenue[\s\S]*Avis sans lien avec ce dossier\./);
    assert.match(await page.locator("[data-artisan-warranty]").innerText(), /Un artisan reviendra contrôler\./);
  });
});
test("p6.o2 : litige en cours ⇒ ni modification ni complément", { skip }, async () => {
  await withPage(setup({ status: "paid" }, { report, report_lock: "dispute" }), async (page) => {
    await page.locator("[data-report-lock=dispute]").waitFor();
    assert.equal(await page.locator("[data-report-addendum-open]").count(), 0);
    assert.equal(await page.getByRole("button", { name: "Modifier le compte rendu" }).count(), 0);
  });
});
test("p4.8 : avenant sans réponse ⇒ « Terminer » inactif, la raison est écrite", { skip }, async () => {
  const overview = `window.overview = { quotes: [{ status: "accepted", amendments: [{ status: "proposed" }] }] };`;
  await withPage(setup({ status: "in_progress" }, { report }, overview), async (page) => {
    await page.locator("[data-closure=blocked]").waitFor();
    assert.match(await page.locator("[data-closure-missing]").innerText(), /la réponse du client à l’avenant/);
    assert.match(await page.locator("section[aria-labelledby='dossier-next']").innerText(), /Compte rendu enregistré\. Le client n’a pas encore répondu/);
    assert.equal(await page.getByRole("button", { name: "Terminer l’intervention" }).isDisabled(), true);
  });
});
test("p5.o4, p8.o3 : dossier perdu ⇒ un seul retour ; candidat non approuvé ⇒ sa candidature", { skip }, async () => {
  const gone = `window.seed.data.interventions = []; window.respond = async () => json({ error: "x" }, 404);`;
  await withPage(setup({}, {}, gone), async (page) => {
    await page.getByRole("heading", { name: "Ce dossier ne vous est plus attribué" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Ouvrir quand même" }).count(), 0);
    await page.getByRole("button", { name: "Retour aux missions" }).click();
    assert.equal(await page.evaluate("window.view"), "missions");
  });
  const candidate = gone + `
window.seed.session.profile = { id: window.uid, role: "artisan", full_name: "A", phone: "", created_at: "2024-01-15T10:00:00Z", artisan_approved: false };
window.seed.session.loadArtisanDossier = async () => ({ artisan_profile: { user_id: window.uid, application_status: "submitted", available: false, siret: "", company_name: "", categories: [], postal_codes: [] }, credentials: [] });`;
  await withPage(setup({}, {}, candidate), async (page) => {
    await page.getByRole("heading", { name: /après validation de votre candidature/ }).waitFor();
    assert.match(await page.evaluate("document.body.innerText") as string, /Votre candidature est en cours d’examen/);
  });
});

const OFFER = (n: number) => ({ id: `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`, category: "socket", city: "Fort-de-France", postal_code: "972**", urgency: "urgent", status: "requested", estimate_min_cents: 8000, estimate_max_cents: 18000, created_at: "2026-11-06T12:00:00+00:00" });
const PROFILE = { user_id: "a0000000-0000-4000-8000-000000000001", company_name: "Atelier Recette", siret: "", legal_status: "SAS ou SASU", employee_count: 3, address: "3 rue des Ateliers, Fort-de-France", postal_codes: ["97200"], categories: ["panel"], available: true, application_status: "approved" };
const PAGE = (items: unknown[], eligible = true) => ({ items, eligible, captured_at: "2026-11-06T12:30:00+00:00", page: { limit: 50, has_more: false, next_cursor: null }, projection: "anonymized", order: "oldest_first", distance: "not_calculated" });
const missions = (list: unknown, profile: object = {}, more = "") => setup({}, {}, `
window.view = "missions"; window.param = ""; window.seed.data.interventions = []; window.actions = []; window.commands = [];
window.seed.session.loadArtisanDossier = async () => ({ artisan_profile: { ...${JSON.stringify(PROFILE)}, ...${JSON.stringify(profile)} }, credentials: [] });
window.seed.session.artisanCommand = async (body) => { window.commands.push(body); return true; };
window.seed.session.action = async (id, a) => { window.actions.push([id, a]); return true; };
window.respond = async (url) => {
  if (url === "/api/artisan-dues") return json({role:"artisan",mandate_active:window.mandate!==false,dues:[]});
  if (url.startsWith("/api/artisan/missions?id=")) return json({ ...${JSON.stringify(PAGE([]))}, items: [${JSON.stringify(OFFER(0))}].map((o) => ({ ...o, id: new URL(url, "http://x").searchParams.get("id") })), net_estimate: null });
  if (url.startsWith("/api/artisan/missions")) return json(${JSON.stringify(list)});
  if (url === "/api/payments/connect") return json({ linked: true, transfers: "inactive", message: "" });
  return json({ error: "x" }, 503);
};
${more}`);

test("p4.1, p4.4, paiement.2 : l’offre touchée s’ouvre sous sa ligne, visible ; accepter se confirme", { skip }, async () => {
  await withPage(missions(PAGE(Array.from({ length: 13 }, (_, n) => OFFER(n + 1)))), async (page) => {
    const last = page.locator("[data-available-offer]").last();
    await last.click();
    const accept = page.locator("[data-available-accept]");
    await accept.waitFor();
    const summary = page.locator("[data-available-point=ready]");
    const box = (await summary.boundingBox())!;
    assert.ok(box.y >= 0 && box.y < 844, `résumé visible (y = ${box.y})`);
    assert.equal(await page.evaluate("document.activeElement.hasAttribute('data-available-point')"), true, "focus sur le résumé");
    assert.equal(await last.evaluate((el: Element) => el.closest("li")?.querySelector("[data-available-point]") !== null), true, "sous la ligne touchée");
    await accept.click();
    assert.deepEqual(await page.evaluate("window.actions"), [], "rien n’est envoyé avant la confirmation");
    await page.getByRole("button", { name: "Annuler" }).click();
    await accept.click();
    await page.locator("[data-available-accept-confirm]").click();
    await page.waitForFunction("window.actions.length === 1");
    assert.deepEqual(await page.evaluate("window.actions[0]"), [OFFER(13).id, "accept_mission"]);
    assert.match(await page.locator("[data-payout-warning]").innerText(), /compte de versement est incomplet/);
  });
});
test("p3.7 : approuvé mais indisponible ⇒ la vraie raison et le bouton pour l’activer", { skip }, async () => {
  await withPage(missions(PAGE([], false), { available: false }), async (page) => {
    const why = page.locator("[data-available-ineligible]");
    await why.waitFor();
    assert.match(await why.innerText(), /Votre compte est approuvé\. Activez votre disponibilité/);
    await why.getByRole("button", { name: "Activer ma disponibilité" }).click();
    assert.deepEqual(await page.evaluate("window.commands"), [{ action: "set_availability", available: true }]);
  });
});
test("p3.2 à p3.5 : SIRET collé avec espaces, clé fausse refusée ; pièce envoyée et ajoutée en une fois", { skip }, async () => {
  const more = (view: string) => `window.view = "${view}"; const upload = window.respond; window.respond = async (url, init) => url === "/api/documents" && init?.method === "POST" ? json({ document: { id: "b2000000-0000-4000-8000-000000000001", name: "kbis.pdf", mime_type: "application/pdf", created_at: "2026-11-05T10:00:00Z" } }, 201) : upload(url);`;
  await withPage(missions(PAGE([]), { application_status: "draft" }, more("application")), async (page) => {
    const siret = page.getByLabel(/^SIRET/);
    await siret.fill("123 456 789 01234");
    assert.equal(await siret.inputValue(), "12345678901234", "aucun chiffre perdu");
    await page.getByRole("button", { name: /Enregistrer le brouillon/ }).first().click();
    assert.match(await page.evaluate("document.body.innerText") as string, /Ce SIRET n’est pas valide : vérifiez les 14 chiffres\./);
    assert.deepEqual(await page.evaluate("window.commands"), []);
    const order = await page.locator("section[aria-labelledby^='app-s']").evaluateAll((els: Element[]) => els.map((el) => { const r = el.getBoundingClientRect(); return [el.getAttribute("aria-labelledby"), Math.round(r.left), r.top] as const; }).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([id]) => id));
    // One column on a phone; on a wide screen the reading order is the left column, then the right one.
    assert.deepEqual(order, ["app-s1", "app-s2", "app-s3", "app-s4", "app-s5"], "sections dans l’ordre de lecture");
  });
  await withPage(missions(PAGE([]), { application_status: "draft" }, more("documents")), async (page) => {
    await page.getByRole("button", { name: /Ajouter le document/ }).first().click();
    const title = page.locator("#link-credential");
    assert.equal(await page.evaluate("document.activeElement.id"), "link-credential");
    assert.ok((await title.boundingBox())!.y < 844, "le formulaire est à l’écran");
    const form = page.locator("form[aria-labelledby=link-credential]");
    await form.locator("input[type=file]").setInputFiles({ name: "kbis.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 test") });
    await form.getByLabel(/Date d’expiration/).fill("2027-06-30");
    await form.getByRole("button", { name: "Envoyer le document" }).click();
    await page.waitForFunction("window.commands.length === 1");
    assert.deepEqual(await page.evaluate("window.commands"), [{ action: "link_credential", document_id: "b2000000-0000-4000-8000-000000000001", kind: "registration", expires_on: "2027-06-30" }]);
  });
});
test("p3.11 : liste vide avec un rayon actif ⇒ le rayon est nommé et s’efface sur place", { skip }, async () => {
  const more = `
let pref = { reference_code: "97209", radius_km: 5, version: 3 }; window.radiusPosts = [];
const others = window.respond;
window.respond = async (url, init) => {
  if (!url.startsWith("/api/artisan/mission-radius")) return others(url);
  if (init?.method === "POST") { window.radiusPosts.push(JSON.parse(init.body)); pref = { reference_code: null, radius_km: null, version: 4 }; }
  return json({ preference: pref, options: [{ code: "97209", name: "Fort-de-France" }, { code: "97213", name: "Le Lamentin" }], source: { url: "https://geo.api.gouv.fr/communes", retrieved_at: "2026-11-01" }, basis: "commune_centres", unknown_postal_policy: "postal_only" });
};`;
  await withPage(missions(PAGE([]), {}, more), async (page) => {
    const empty = page.locator("[data-available-empty=radius]");
    await empty.waitFor();
    assert.match(await empty.innerText(), /Aucune offre dans un rayon de 5 km autour de Fort-de-France/);
    await empty.getByRole("button", { name: "Effacer le rayon" }).click();
    await page.waitForFunction("window.radiusPosts.length === 1");
    assert.equal((await page.evaluate("window.radiusPosts[0].radius_km")) as null, null);
    await empty.waitFor({ state: "detached" });
  });
});
test("p3.8, p4.3 : accueil ⇒ refus annoncé sans consigne périmée ; mission d’équipe ouverte d’un geste", { skip }, async () => {
  const TEAM = "70000000-0000-4000-8000-000000000001", JOB = "20000000-0000-4000-8000-000000000001", at = "2026-12-20T10:00:00.000Z";
  const row = { id: TEAM, name: "Équipe Nord", owner_id: "a0000000-0000-4000-8000-000000000009", version: 4, role: "technician", active: true };
  const assignment = { version: 1, technician_id: "a0000000-0000-4000-8000-000000000001", state: "assigned", updated_at: at };
  const mission = { team_id: TEAM, intervention: { id: JOB, category: "panel", status: "accepted", description: "Le tableau disjoncte.", address: "12 rue des Alizés", postal_code: "97200", city: "Fort-de-France", access_details: "Portail bleu" }, appointment: null, assignment: { ...assignment, note: "" }, holder: { full_name: "Paul Titulaire", phone: "0696 00 00 01" }, client_phone: null, permissions: { can_assign: false, can_acknowledge: true, can_complete: false } };
  const more = `window.view = "overview";
const others = window.respond;
window.respond = async (url) => {
  if (url.startsWith("/api/provider-team-invitations")) return json({ records: [], next_after: null });
  if (url.includes("/missions/")) return json(${JSON.stringify(mission)});
  if (url.startsWith("/api/provider-teams/")) { const section = new URL(url, "http://x").searchParams.get("section"); return json({ team: ${JSON.stringify(row)}, section, records: section === "missions" ? [${JSON.stringify({ id: JOB, category: "panel", status: "accepted", city: "Fort-de-France", assignment })}] : [], next_after: null }); }
  if (url.startsWith("/api/provider-teams")) return json({ records: [${JSON.stringify(row)}], next_after: null });
  return others(url);
};`;
  const refused = more + `window.seed.session.profile = { id: window.uid, role: "artisan", full_name: "A", phone: "", created_at: "2024-01-15T10:00:00Z", artisan_approved: false };`;
  await withPage(missions(PAGE([]), { application_status: "changes_requested", refused_at: at }, refused), async (page) => {
    await page.getByText("Votre candidature a été refusée").waitFor();
    assert.doesNotMatch(await page.evaluate("document.body.innerText") as string, /soumettez-le à nouveau/);
    await page.getByRole("button", { name: "Voir le motif" }).waitFor();
  });
  await withPage(missions(PAGE([]), {}, more), async (page) => {
    await page.locator("[data-team-missions] button").first().click();
    await page.getByText("Portail bleu").waitFor();
    assert.equal(await page.locator('a[href="tel:0696000001"]').count(), 1, "téléphone du titulaire");
  });
});
