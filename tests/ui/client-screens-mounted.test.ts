// Client dossier and quote, mounted for real (live ClientSpace, local Chromium) at 390 and 1280 px:
// photos in the page, steps that do not touch, very long words, confirmation before a commitment,
// cancellation until the departure. QA_SHOTS=<folder> also writes one picture per state.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { serveLiveClient } from "./client-live-space-harness";

const PW = process.env.QA_PLAYWRIGHT_PATH || path.join(homedir(), ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright");
const CHROMIUM = process.env.QA_CHROMIUM_PATH || path.join(homedir(), "Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell");
const skip = existsSync(path.join(PW, "index.mjs")) && existsSync(CHROMIUM) ? false : "local Playwright/Chromium not found (SKIPPED, never PASS)";
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const LONG = "https://carte.example/" + "a".repeat(300);

const setup = (o: { status: string; stage?: string; quote?: "sent" | "accepted"; view?: string; long?: boolean; paidOnline?: boolean }) => `
const J = "d0000000-0000-4000-8000-000000000001", A = "a0000000-0000-4000-8000-000000000001", Q = "e0000000-0000-4000-8000-000000000001";
window.uid = "c0000000-0000-4000-8000-000000000001";
window.view = ${JSON.stringify(o.view ?? "detail")}; window.param = window.view === "quote" ? Q : J;
const status = ${JSON.stringify(o.status)};
const text = ${JSON.stringify(o.long ? LONG : "Prise qui ne marche plus dans la cuisine")};
const assigned = !["requested", "cancelled"].includes(status);
const job = { id: J, client_id: window.uid, artisan_id: assigned ? A : null, site_id: null, category: "panel", description: text, address: ${JSON.stringify(o.long ? LONG : "3 rue des Ateliers")}, postal_code: "97200", city: "Fort-de-France", urgency: "scheduled", status, estimate_min_cents: 6000, estimate_max_cents: 18000, created_at: "2026-12-26T14:00:00Z", updated_at: "2026-12-26T14:00:00Z", completed_at: ["completed", "paid"].includes(status) ? "2026-12-26T20:00:00Z" : null, paid_at: status === "paid" ? "2026-12-26T21:00:00Z" : null, travel_stage: ${JSON.stringify(o.stage ?? "planned")} };
const quote = { id: Q, intervention_id: J, artisan_id: A, lines: [{ label: "Prise murale", quantity: 1, unit_price_cents: 7944 }], subtotal_cents: 7944, tax_rate: 8.5, tax_cents: 675, total_cents: 8619, status: ${JSON.stringify(o.quote ?? "sent")}, created_at: "2026-12-26T17:00:00Z", accepted_at: ${o.quote === "accepted" ? '"2026-12-26T17:30:00Z"' : "null"} };
const doc = (n, owner) => ({ id: "b1000000-0000-4000-8000-00000000000" + n, intervention_id: J, owner_id: owner, name: "photo.jpg", mime_type: "image/jpeg", created_at: "2026-12-26T14:05:00Z" });
const lim = { limited: false, limit: 100 };
window.done = [];
window.respond = (u) => {
  const ok = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  if (u.startsWith("/api/documents?id=")) return ok({ url: "https://files.example.test/signed.png" });
  if (u.startsWith("/api/payments/checkout")) return ok({ available: false });
  if (u.includes("/booking-location") && ${o.long ? "true" : "false"}) return ok({ booking_location: { latitude: null, longitude: null, access_details: text } });
  if (u.startsWith("/api/quotes/")) return ok({ quote, intervention: { id: J, category: "panel", status, site_id: null }, version: { current_quote_id: Q, is_current: true } });
  if (u.startsWith("/api/warranty")) return ok({ cases: [], enabled: true, next_cursor: null, has_active: false, availability: status === "paid" ? { state: "open", open_until: "2027-12-26T20:00:00Z", requests_enabled: true } : { state: "awaiting_payment", open_until: null, requests_enabled: true } });
  return new Response("{}", { status: 503 });
};
window.seed = { data: { interventions: [job], quotes: ${o.quote ? "[quote]" : "[]"}, payments: [], documents: [doc(1, window.uid), doc(2, window.uid), doc(3, A)], messages: [{ id: "m1", intervention_id: J, author_id: window.uid, attachment_id: doc(2).id, body: "", created_at: "2026-12-26T14:05:00Z" }], limits: { interventions: lim, quotes: { limited: false, limit: 200 }, sites: lim, organizations: { limited: false, limit: 50 } } }, session: {
  uploads: [], selectedQuoteId: window.view === "quote" ? Q : "",
  features: new Proxy({}, { get: (_t, k) => k === "demo" ? false : k === "quoteDocuments" ? { load: async () => ({ intervention: { id: J, status, artisan_id: A, site_id: null }, viewer: { role: "client", is_artisan: false, can_manage: true, is_admin: false }, issuer: { ready: true, missing: [] }, history: [], settlement: "not_connected", quotes: [{ ...quote, reference: "DEV-E00000", terms: { valid_until: null, validity: "unspecified" }, permissions: { can_set_terms: false, can_generate: false, can_propose: false }, documents: [], amendments: [] }] }) } : () => new Proxy({}, { get: (_x, m) => (m === "then" ? undefined : async () => { throw new Error("503"); }) }) }),
  action: async (id, action, extra) => { window.done.push([id, action, extra ?? null]); return true; },
  loadOperations: async () => ({ participants: assigned ? [{ role: "artisan", full_name: "Jean Martin", phone: "0696000000" }] : [], appointment: null, report: null, history: [], history_limit: 50, travel_stage: job.travel_stage,
    milestones: { assigned_at: assigned ? "2026-12-26T16:15:00Z" : null, started_at: ["completed", "paid"].includes(status) ? "2026-12-26T18:00:00Z" : null, cancelled_at: status === "cancelled" ? "2026-12-26T15:00:00Z" : null } }),
} };
if (window.view === "profile") Object.assign(window.seed.session, { displayName: ${JSON.stringify("Marie" + "e".repeat(44) + " Durand")}, profile: { id: window.uid, role: "client", full_name: ${JSON.stringify("Marie" + "e".repeat(44) + " Durand")}, phone: "", created_at: "2024-01-15T10:00:00Z", artisan_approved: false } });
`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function mounted(states: [name: string, setup: string, check: (page: any, width: number) => Promise<void>][]) {
  const pw = await import(pathToFileURL(path.join(PW, "index.mjs")).href);
  const browser = await pw.chromium.launch({ executablePath: CHROMIUM, headless: true });
  try {
    for (const [name, code, check] of states) {
      const { server, url } = await serveLiveClient(code);
      try {
        for (const width of [390, 1280]) {
          const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: "Europe/Paris" });
          const page = await context.newPage();
          page.setDefaultTimeout(8000);
          const errors: string[] = [];
          page.on("pageerror", (e: Error) => errors.push(String(e)));
          await page.route("https://files.example.test/**", (route: { fulfill: (r: object) => Promise<void> }) => route.fulfill({ contentType: "image/png", body: PIXEL }));
          await page.goto(url);
          await page.locator("h1").first().waitFor().catch((e: Error) => assert.fail(`${name}: ${errors[0] ?? e.message}`));
          await page.waitForTimeout(400);
          await check(page, width);
          if (process.env.QA_SHOTS) await page.screenshot({ path: path.join(process.env.QA_SHOTS, `${name}-${width}.png`), fullPage: true });
          assert.ok(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), `${name} ${width}: no sideways scroll`);
          assert.deepEqual(errors, [], `${name} ${width}`);
          await context.close();
        }
      } finally {
        server.closeAllConnections();
        server.close();
      }
    }
  } finally {
    await browser.close();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const words = async (page: any): Promise<string> => String(await page.evaluate("document.getElementById('app').innerText")).replace(/\s+/g, " ");

test("dossier du client : photos, étapes, dates, annulation et mots très longs à 390 et 1280 px", { skip }, async () => {
  await mounted([
    ["cancelled", setup({ status: "cancelled" }), async (page) => {
      const t = await words(page);
      assert.match(t, /Aucun artisan n’a été attribué : cette demande est annulée\./);
      assert.doesNotMatch(t, /attend qu’un artisan/);
      assert.match(t, /Demande annulée 26 déc\.,? (à )?11:00/, "Martinique time on a Paris device");
    }],
    ["accepted", setup({ status: "accepted", quote: "accepted" }), async (page) => {
      const labels = await page.locator('ol[aria-label="Avancement"] li').evaluateAll((items: HTMLElement[]) => items.map((li) => {
        const range = document.createRange();
        range.selectNodeContents(li.lastChild!.nodeType === 3 ? li.lastChild! : li.childNodes[1]);
        const box = range.getBoundingClientRect();
        return [box.left, box.right];
      }));
      for (let n = 1; n < labels.length; n++) assert.ok(labels[n][0] - labels[n - 1][1] >= 2, `labels ${n} and ${n + 1} are apart`);
      const list = page.locator("[data-dossier-photos]");
      await list.scrollIntoViewIfNeeded();
      assert.equal(await list.locator("li").count(), 3, "each photo once");
      await list.locator("img").first().waitFor();
      assert.match(await list.innerText(), /Votre demande : ajoutée par vous[\s\S]*Conversation : ajoutée par vous[\s\S]*Dossier : ajoutée par l’artisan/);
      const t = await words(page);
      assert.match(t, /Artisan attribué 26 déc\.,? (à )?12:15/);
      assert.match(t, /Demande non urgente/);
      assert.doesNotMatch(t, /Estimation indicative/);
      await page.getByRole("button", { name: "Annuler la demande" }).click();
      const keep = page.getByRole("button", { name: "Garder ma demande" });
      assert.equal(await keep.evaluate((b: HTMLElement) => b === document.activeElement), true, "keyboard on the choice that changes nothing");
      await keep.click();
      assert.deepEqual(await page.evaluate("window.done"), []);
      await page.getByRole("button", { name: "Annuler la demande" }).click();
      await page.getByRole("button", { name: "Confirmer l’annulation" }).click();
      assert.equal(await page.evaluate("window.done[0][1]"), "cancel");
    }],
    ["en-route", setup({ status: "accepted", stage: "en_route", quote: "accepted" }), async (page) => {
      assert.equal(await page.getByRole("button", { name: "Annuler la demande" }).count(), 0);
      assert.match(await words(page), /L’artisan est déjà en route : la demande ne peut plus être annulée d’ici/);
    }],
    ["completed", setup({ status: "completed", quote: "accepted" }), async (page) => {
      const t = await words(page);
      assert.match(t, /La garantie s’ouvrira une fois le règlement confirmé\./);
      assert.doesNotMatch(t, /suivi du déplacement est proposé/);
      assert.match(t, /Commencée 26 déc\.,? (à )?14:00/);
    }],
    ["paid", setup({ status: "paid", quote: "accepted" }), async (page) => {
      assert.match(await words(page), /Vous pouvez demander la garantie jusqu’au 26 déc\. 2027\./);
    }],
    ["long", setup({ status: "requested", long: true }), async (page) => {
      await page.getByText("Complément d’accès").waitFor();
    }],
  ]);
});

test("p8.3 — profil : un prénom de 49 caractères ne fait pas défiler la page de côté", { skip }, async () => {
  await mounted([["profile", setup({ status: "requested", view: "profile" }), async (page) => {
    assert.match(await words(page), /Marieeeee+ Durand/);
  }]]);
});

test("devis : accepter demande une confirmation qui rappelle le total", { skip }, async () => {
  await mounted([["quote", setup({ status: "quoted", quote: "sent", view: "quote" }), async (page) => {
    await page.getByRole("button", { name: "Accepter le devis" }).waitFor();
    await page.getByRole("button", { name: "Accepter le devis" }).click();
    assert.deepEqual(await page.evaluate("window.done"), [], "nothing on the first press");
    assert.match(await words(page), /Accepter ce devis de 86,19 € TTC \?/);
    assert.match(await words(page), /la demande reste annulable tant que l’artisan n’est pas parti/);
    if (process.env.QA_SHOTS) return;
    await page.getByRole("button", { name: "Retour" }).last().click();
    await page.getByRole("button", { name: "Accepter le devis" }).click();
    await page.getByRole("button", { name: "Oui, accepter ce devis" }).click();
    assert.equal(await page.evaluate("window.done[0][1]"), "accept_quote");
  }]]);
});
