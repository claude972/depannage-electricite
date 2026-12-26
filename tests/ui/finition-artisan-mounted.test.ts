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
    window.quotes.push(sentQuote("${Q2}")); window.job.status = "quoted"; window.rerender();
    return { ok: true, envelope: { version: 3, assignment_token: TOKEN, current_quote_id: "${Q2}", draft: null, quote_id: "${Q2}" } };
  },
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
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "fr-FR" })).newPage();
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(String(e)));
    await page.goto(url);
    try { await body(page, errors); } catch (e) { console.log("BODY:", ((await page.evaluate("document.body.innerText")) as string).slice(0, 1500), errors); throw e; }
    assert.ok(((await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")) as number) <= 0, "aucun défilement de côté à 390 px");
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
    await page.waitForFunction("window.terms.length === 1");
    assert.deepEqual(await page.evaluate("window.terms"), [{ action: "set_terms", quote_id: Q2, valid_until: until }]);
    const lines = (await page.evaluate("window.drafts[0].lines")) as { label: string; unit_price_cents: number }[];
    assert.deepEqual(lines.map((l) => [l.label, l.unit_price_cents]), [["Déplacement", 20000], ["Majoration d’urgence (+25 %)", 5000]]);
    assert.equal(await page.locator("[data-quote-validity-failed]").count(), 0);
  });
});
test("p4.9 : validité non enregistrée ⇒ l’artisan est prévenu et sait où la mettre", { skip }, async () => {
  await withPage(setup({}, {}, "window.termsFail = true;"), async (page) => {
    await page.getByLabel("Prix unitaire HT (€)").first().fill("100");
    await page.locator("[data-tax-rate]").selectOption("8.5");
    await page.getByRole("button", { name: "Envoyer le devis au client" }).click();
    await page.locator("[data-quote-validity-failed]").waitFor();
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
