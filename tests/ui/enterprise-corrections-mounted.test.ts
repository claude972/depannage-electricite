// Organisation space in a real browser (local Chromium): account without any organisation, sites table
// at 1280 px, spacing of the screens reported on 2026-12-26.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { ROOT } from "../documents/harness";
import { skip, withApp } from "./real-app-harness";

const NEW_ACCOUNT = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { EnterpriseSpace } from "./components/role/enterprise-space";
import { ThemeProvider } from "./components/app/theme-provider";
import { EMPTY_WORKSPACE, EMPTY_PROFESSIONAL } from "./components/app/types";
const USER = "10000000-0000-4000-8000-000000000001";
window.created = [];
const known = {
  mode: "live", loading: false, busy: false, role: "manager", data: EMPTY_WORKSPACE, professional: EMPTY_PROFESSIONAL, capabilities: { professional: "available" },
  mutationContext: { generation: () => 0, userId: () => USER }, profileId: USER, displayName: "Marie Joseph", membershipRole: null, activeOrganizationId: "", activeSiteId: "",
  error: "", notice: "", selectedId: "", selectedQuoteId: "", uploads: [], notifications: [], refreshedAt: 1, view: location.hash.slice(1), param: "", keptRequest: null,
  createSite: async (values) => { window.created.push(values); },
};
const session = new Proxy(known, { get: (t, k) => (k in t ? t[k] : async () => ({})) });
window.fetch = async () => Response.json({ error: "x" }, { status: 503 });
createRoot(document.getElementById("app")).render(h(ThemeProvider, null, h(EnterpriseSpace, { session })));
`;

test("compte sans organisation : une seule chose à faire partout, formulaire ouvert avec le curseur dans le nom", { skip }, async () => {
  const out = await build({
    absWorkingDir: ROOT, stdin: { contents: NEW_ACCOUNT, resolveDir: ROOT, loader: "tsx" }, bundle: true, write: false, outdir: "out", platform: "browser", format: "iife", jsx: "automatic",
    loader: { ".css": "local-css", ".svg": "dataurl", ".png": "dataurl" }, logLevel: "error",
    define: { "process.env.NODE_ENV": '"development"', "process.env.NEXT_PUBLIC_SUPABASE_URL": "undefined", "process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY": "undefined" },
  });
  const js = out.outputFiles.find((f) => f.path.endsWith(".js"))!.text;
  const css = readFileSync(path.join(ROOT, "app/globals.css"), "utf8") + out.outputFiles.filter((f) => f.path.endsWith(".css")).map((f) => f.text).join("\n");
  const server = createServer((_rq, rs) => { rs.setHeader("content-type", "text/html; charset=utf-8"); rs.end(`<!doctype html><meta name="viewport" content="width=device-width"><style>${css}</style><div id="app"></div><script>${js}</script>`); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const pw = await import(pathToFileURL(path.join(process.env.QA_PLAYWRIGHT_PATH || "/Users/claudebrafa/rea/node_modules/playwright-core", "index.mjs")).href);
  const browser = await pw.chromium.launch({ executablePath: process.env.QA_CHROMIUM_PATH, headless: true, timeout: 30_000 });
  try {
    for (const width of [390, 1280]) for (const view of ["requests", "new", "approvals", "contracts", "reports", "invoices", "sites"]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors: string[] = [];
      page.on("pageerror", (e: Error) => errors.push(e.message));
      await page.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/#${view}`);
      await page.waitForSelector(view === "sites" ? "form" : "[data-first-site]");
      const text: string = await page.locator("main").first().innerText();
      assert.doesNotMatch(text, /pas membre|Chargement des interventions|Choisissez une organisation|Décisions en attente/, `${view} ${width}`);
      assert.ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${view} ${width}: overflow`);
      if (view === "sites") {
        assert.equal(await page.evaluate("document.activeElement.closest('.field')?.textContent.includes('Nom de votre entreprise ou syndic')"), true, "cursor in the first field");
        await page.keyboard.type("Syndic du Robert");
        await page.getByLabel("Nom du site").fill("Résidence");
        await page.getByLabel("Adresse", { exact: true }).fill("14 rue Garnier-Pagès, 97231 Le Robert");
        await page.getByRole("button", { name: "Enregistrer le site" }).click();
        await page.waitForFunction("window.created.length === 1");
        assert.equal(await page.evaluate("window.created[0].organization_name"), "Syndic du Robert");
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
});

test("sites et tableau de bord à 1280 px : actions visibles sans défiler, cinq indicateurs sur une ligne", { skip }, async () => {
  await withApp(async (open) => {
    const sites = await open("manager-sites", 1280);
    const table = await sites.page.evaluate(`(() => { const t = [...document.querySelectorAll("table")][0]; const box = t.parentElement.getBoundingClientRect();
      return { fits: t.scrollWidth <= t.parentElement.clientWidth + 1, last: [...t.querySelectorAll("tbody tr td:last-child button")].every((b) => b.getBoundingClientRect().right <= box.right), hint: /Faites défiler/.test(document.body.innerText) }; })()`);
    assert.deepEqual(table, { fits: true, last: true, hint: false });
    await sites.page.context().close();
    const overview = await open("manager-overview", 1280);
    const tops = await overview.page.evaluate(`[...document.querySelectorAll('[class*="kpis"] > div')].map((d) => Math.round(d.getBoundingClientRect().top))`);
    assert.equal(tops.length, 5);
    assert.equal(new Set(tops).size, 1);
    await overview.page.context().close();
  });
});
