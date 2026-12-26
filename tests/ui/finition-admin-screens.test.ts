// Lot backoffice (26 déc. 2026) : écrans administrateur montés pour de vrai (AdminSpace, session factice, 390 px).
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { serveLiveAdmin } from "./admin-live-space-harness";
import { skip, withApp } from "./real-app-harness";

const PW = process.env.QA_PLAYWRIGHT_PATH || "";
const CHROMIUM = process.env.QA_CHROMIUM_PATH;
const D = "11111111-1111-4111-8111-111111111111", C = "22222222-2222-4222-8222-222222222222", O = "33333333-3333-4333-8333-333333333333";
const LONG = "Tableau" + "x".repeat(300);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function mounted(setup: string, run: (page: any, errors: string[]) => Promise<void>, width = 390) {
  const { server, url } = await serveLiveAdmin(setup);
  const pw = await import(pathToFileURL(path.join(PW, "index.mjs")).href);
  const browser = await pw.chromium.launch({ executablePath: CHROMIUM, headless: true });
  try {
    const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
    page.setDefaultTimeout(10_000);
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    await page.goto(url);
    await run(page, errors);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
}

const dossier = `const dossier = { id: "${D}", client_id: "${C}", artisan_id: null, site_id: null, category: "panel", urgency: "standard", status: "requested", description: ${JSON.stringify(LONG)}, address: ${JSON.stringify(LONG)}, postal_code: "97200", city: "Fort-de-France", estimate_min_cents: 9000, estimate_max_cents: 12000, created_at: "2026-12-20T10:00:00Z", updated_at: "2026-12-20T10:00:00Z", completed_at: null, paid_at: null };`;

test("p8.o1 : un très long mot se replie, la fiche du dossier reste à 390 px", { skip }, async () => {
  await mounted(`${dossier}
window.view = "detail"; window.param = "${D}";
window.seed = { data: { interventions: [dossier] }, session: { selectedId: "${D}", loadAdminIntervention: async () => ({ intervention: dossier, quotes: [], quotes_limit: 50, quotes_limited: false, audit: { status: "ok", limit: 50, limited: false, items: [{ id: "a1", actor_id: "${C}", action: "intervention.created", created_at: "2026-12-20T10:00:00Z" }] } }), loadOperations: async () => ({
  participants: [{ id: "${C}", full_name: "${LONG}", role: "client", phone: "" }], appointment: null, travel_stage: "not_started", report: null, history_limit: 50, documents: [],
  history: [{ id: 1, kind: "appointment", actor_id: "${C}", created_at: "2026-12-20T10:00:00Z" }] }) } };`, async (page) => {
    await page.getByText(/^Tableaux+/).first().waitFor();
    await page.getByText(/^Rendez-vous · Tableaux+/).waitFor();
    // The page itself hides sideways overflow: measure the text blocks, not only the page.
    const wide = await page.evaluate(() => [...document.querySelectorAll("main p, main span, main strong, main dd, main li, main button")]
      .filter((e) => !e.closest("table") && e.getBoundingClientRect().right > 390).map((e) => `${e.tagName} ${e.className} ${Math.round(e.getBoundingClientRect().right)}`));
    assert.deepEqual(wide, []);
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  });
});

test("relecture : dans la fiche, un bouton d’un seul mot n’est jamais coupé et le journal garde sa marge", { skip }, async () => {
  await mounted(`${dossier}
const plain = { ...dossier, description: "Panne", address: "1 rue Test" };
window.view = "detail"; window.param = "${D}";
window.seed = { data: { interventions: [plain] }, session: { selectedId: "${D}", loadAdminIntervention: async () => ({ intervention: plain, quotes: [], quotes_limit: 50, quotes_limited: false, audit: { status: "ok", limit: 50, limited: false, items: [{ id: "a1", actor_id: "${C}", action: "create", created_at: "2026-12-20T10:00:00Z" }] } }) } };`, async (page) => {
    await page.getByText("Toutes les actions du journal sont affichées.").waitFor();
    await page.getByRole("button", { name: "Réessayer" }).first().waitFor();
    // « Réessayer » was written « Réessaye / r » : a single word stays on one line.
    const cut = await page.evaluate(() => [...document.querySelectorAll("main button")].filter((b) => {
      const text = (b.textContent || "").trim();
      if (!text || /\s/.test(text)) return false;
      const range = document.createRange(); range.selectNodeContents(b);
      return new Set([...range.getClientRects()].filter((r) => r.width > 1).map((r) => Math.round(r.top))).size > 1;
    }).map((b) => b.textContent));
    assert.deepEqual(cut, []);
    const inset = await page.evaluate(() => {
      const line = [...document.querySelectorAll("main p")].find((p) => p.textContent === "Toutes les actions du journal sont affichées.")!;
      const panel = line.closest("section")!;
      return Math.round(line.getBoundingClientRect().left - panel.getBoundingClientRect().left);
    });
    assert.ok(inset >= 12, `journal inset ${inset}`);
  });
});

test("p5.2 : l’artisan qui ne peut pas recevoir le dossier est grisé, avec la raison du serveur", { skip }, async () => {
  const OUT = "55555555-5555-4555-8555-555555555555";
  await mounted(`${dossier}
const plain = { ...dossier, description: "Panne", address: "1 rue Test" };
const artisan = (id, full_name, assignment) => ({ id, full_name, phone: "", created_at: "2026-12-01T10:00:00Z", artisan_approved: true, company_name: null, application_status: "approved", assignment });
window.view = "detail"; window.param = "${D}"; window.asked = [];
window.seed = { data: { interventions: [plain] }, session: { selectedId: "${D}",
  loadAdminOverview: async () => ({ capabilities: { list_limit: 50, dispatch_before_quote_acceptance: true }, counts: {}, financial: {}, interventions: [plain], artisans: [], clients: [], organizations: [], quotes: [], payments: [], reviews: [], audit: [] }),
  loadAdminIntervention: async () => ({ intervention: plain, quotes: [], quotes_limit: 50, quotes_limited: false }),
  loadAdminDirectory: async (kind, q) => { window.asked.push(q); return { kind, filters: {}, items: [
    artisan("${O}", "Jean Volt", { eligible: true, refusal: null, reason: null, available: true, postal_codes: ["97200"], categories: ["panel"] }),
    artisan("${OUT}", "Paul Loin", { eligible: false, refusal: "artisan_out_of_zone", reason: "Cet artisan ne couvre pas le code postal 97200.", available: true, postal_codes: ["97290"], categories: ["panel"] }),
  ], page: { limit: 25, has_more: false, next_cursor: null, total: 2 } }; } } };`, async (page) => {
    const refused = page.locator(`[data-picker-option="${OUT}"]`);
    await refused.waitFor();
    assert.equal(await refused.locator("input").isDisabled(), true);
    assert.match(await refused.innerText(), /ne couvre pas le code postal 97200/);
    assert.equal(await page.locator(`[data-picker-option="${O}"] input`).isDisabled(), false);
    assert.ok((await page.evaluate("window.asked") as { for_intervention?: string }[]).every((q) => q.for_intervention === D));
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  });
});

test("p5.8 : une organisation s’ouvre : propriétaire nommé et dossiers de ses sites", { skip }, async () => {
  await mounted(`${dossier}
window.view = "admin-clients"; window.queries = [];
window.respond = (url) => {
  if (!url.startsWith("/api/admin/organizations/${O}?")) return new Response("{}", { status: 503 });
  const part = new URL(url, location.origin).searchParams.get("part");
  return Response.json({ part, ...page(part === "members" ? [{ user_id: "${C}", full_name: "Membre Test", role: "viewer" }] : [{ id: "${D}", name: "Site témoin", type: "office", address: "Rue Test", archived_at: null }]) });
};
const page = (items) => ({ items, page: { limit: 25, has_more: false, next_cursor: null, total: items.length } });
window.seed = { session: {
  loadAdminDirectory: async (kind) => ({ kind, filters: {}, ...page(kind === "organizations" ? [{ id: "${O}", owner_id: "${C}", name: "Syndic des Palmiers", created_at: "2026-12-01T10:00:00Z" }] : []) }),
  loadAdminDirectoryItem: async () => ({ id: "${C}", full_name: "Marie Test", phone: "0596 00 00 00", role: "manager", created_at: "2026-12-01T10:00:00Z" }),
  loadAdminInterventions: async (q) => { window.queries.push(q); return { interventions: [{ ...dossier, description: "Panne" }], ...page([1]), filters: {} }; },
} };`, async (page) => {
    await page.locator(`[data-organization-open="${O}"]`).click();
    const record = page.locator(`[data-organization-record="${O}"]`);
    await record.getByRole("button", { name: "Marie Test" }).waitFor();
    await record.getByText("INT-111111").first().waitFor();
    await record.locator('[data-organization-part="members"]').getByText("Membre Test").first().waitFor();
    await record.locator('[data-organization-part="sites"]').getByText("Site témoin").first().waitFor();
    assert.ok((await page.evaluate((o: string) => (window as unknown as { queries: { organization_id?: string }[] }).queries.some((q) => q.organization_id === o), O)));
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  });
});

test("donnees.1 : clôture d’un dossier accepté — motif exigé, confirmation, une seule commande", { skip }, async () => {
  await mounted(`${dossier}
const accepted = { ...dossier, status: "accepted", artisan_id: "${O}", description: "Panne", address: "1 rue Test" };
window.view = "detail"; window.param = "${D}"; window.ops = [];
window.seed = { data: { interventions: [accepted] }, session: { selectedId: "${D}", loadAdminIntervention: async () => ({ intervention: accepted, quotes: [], quotes_limit: 50, quotes_limited: false }), operate: async (id, op) => { window.ops.push([id, op]); return true; } } };`, async (page) => {
    const panel = page.locator("[data-admin-close]");
    await panel.getByRole("button", { name: "Clôturer ce dossier" }).click();
    await panel.getByText("Expliquez pourquoi en 10 caractères au moins.").waitFor();
    await panel.getByLabel("Motif de la clôture (obligatoire)").fill("Client injoignable depuis un mois");
    await panel.getByRole("button", { name: "Clôturer ce dossier" }).click();
    assert.deepEqual(await page.evaluate("window.ops"), [], "nothing before the confirmation");
    await page.getByRole("button", { name: "Confirmer la clôture" }).click();
    assert.deepEqual(await page.evaluate("window.ops"), [[D, { action: "admin_close", reason: "Client injoignable depuis un mois" }]]);
  });
});

for (const [name, mfa, expected] of [
  ["sans second facteur : invitation et contenu", { enrolled: false, verified: false, step_up_required: false }, "Protégez votre compte d’administration"],
  ["second facteur actif, session sans code : le code est demandé dès l’entrée", { enrolled: true, verified: false, step_up_required: true }, null],
] as const)
  test(`securite.3 / p6.o3 : ${name}`, { skip }, async () => {
    await mounted(`window.view = "admin-warranty"; window.seed = { session: { platformAccess: { mfa: ${JSON.stringify(mfa)} } } };`, async (page) => {
      if (expected) await page.getByRole("heading", { name: expected }).waitFor();
      else {
        await page.locator('[data-module="platform-operations"]').first().waitFor();
        assert.match(await page.locator("main").innerText(), /deux étapes|code/i);
        assert.equal(await page.getByRole("heading", { name: "Protégez votre compte d’administration" }).count(), 0);
      }
      assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390);
    });
  });

test("p5.5, p5.o2, p5.16 : la file d’assistance nomme le demandeur et ouvre sa fiche", { skip }, async () => {
  await mounted(`window.view = "admin-messages";
const ticket = { id: "44444444-4444-4444-8444-444444444444", creator_id: "${C}", creator_name: "Marie Test", creator_role: "client", intervention_id: null, subject: "Question", status: "open", version: 1, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-24T10:00:00Z", last_message_at: "2026-12-01T10:00:00Z" };
window.seed = { session: { loadSupportTickets: async () => ({ tickets: [ticket], page: { limit: 25, total: 1, has_more: false, next_cursor: null }, filters: {} }) } };`, async (page) => {
    const name = page.locator(`[data-ticket-creator="${C}"]`).first();
    await name.getByRole("button", { name: "Marie Test" }).waitFor();
    const text = await page.locator("main").innerText();
    assert.match(text, /AST-444444/);
    assert.match(text, /24 déc/);
    await name.getByRole("button", { name: "Marie Test" }).click();
    assert.deepEqual(await page.evaluate("window.gone"), [["admin-clients", C]]);
  });
});

test("p6.14 : les libellés des étapes du client ne se touchent pas à 390 px", { skip }, async () => {
  await withApp(async (open) => {
    const { page } = await open("client-detail.demo-001", 390);
    const stepper = page.locator('ol[class*="stepper"]').first();
    await stepper.waitFor();
    const gaps = await stepper.locator("li").evaluateAll((lis: HTMLElement[]) => {
      const boxes = lis.map((li) => { const r = document.createRange(); r.selectNodeContents(li.lastChild!); return r.getBoundingClientRect(); });
      return boxes.slice(1).map((b, i) => Math.round(b.left - boxes[i].right));
    });
    assert.ok(gaps.every((g: number) => g >= 3), JSON.stringify(gaps));
  });
});

for (const view of ["admin-messages", "support-queue"]) {
  test("signalement dans " + view + " : lecture, retrait motivé et rétablissement", { skip }, async () => {
    await mounted(`window.view = "${view}"; window.param = "${D}";
const ticket = { id: window.param, creator_id: "${C}", creator_name: "Marie Test", creator_role: "client", intervention_id: "${O}", subject: "Message signalé, dossier TEST", status: "open", version: 1, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-24T10:00:00Z" };
window.seed = { session: { platformAccess: { capabilities: { support: true, support_status: true } }, loadSupportTicket: async () => ({ ticket, events: [], messages: [], permissions: { can_set_status: true, can_reply: true }, page: { total_messages: 0, total_events: 0, has_more: false, next_after_version: null } }) } };
window.commands = [];
const message = { id: "${C}", intervention_id: "${O}", reference: "TEST", author_name: "Exemple", created_at: ticket.created_at, body: "${LONG}", photo: false, reports: 1, removal: null };
window.respond = (url, init) => {
  if (url !== "/api/support/" + window.param + "/message") return Response.json({ error: "Indisponible" }, { status: 503 });
  if (init.body) {
    const cmd = JSON.parse(init.body); window.commands.push(cmd);
    message.removal = cmd.action === "remove" ? { reason: cmd.reason, removed_at: ticket.updated_at, removed_by: "Admin" } : null;
  }
  return Response.json({ can_moderate: true, message });
};`, async (page) => {
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const reason = page.getByLabel("Motif du retrait", { exact: true });
      await reason.waitFor();
      assert.equal(await button("Retirer le message").isDisabled(), true);
      await reason.fill("Insultes");
      await button("Retirer le message").click();
      assert.deepEqual(await page.evaluate("window.commands"), []);
      await button("Confirmer le retrait").click();
      await button("Rétablir le message").click();
      await button("Confirmer le rétablissement").click();
      await reason.waitFor();
      assert.deepEqual(await page.evaluate("window.commands"), [{ action: "remove", reason: "Insultes" }, { action: "restore", reason: "" }]);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    }, view === "admin-messages" ? 390 : 1280);
  });
}
