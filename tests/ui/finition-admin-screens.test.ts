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

test("p5.8 : une organisation s’ouvre : propriétaire nommé et dossiers de ses sites", { skip }, async () => {
  await mounted(`${dossier}
window.view = "admin-clients"; window.queries = [];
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
    assert.ok((await page.evaluate((o: string) => (window as unknown as { queries: { organization_id?: string }[] }).queries.some((q) => q.organization_id === o), O)));
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390);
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
