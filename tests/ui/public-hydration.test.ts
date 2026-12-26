// Accueil et pages d’information (usage.2) : le premier rendu du navigateur doit être le HTML du
// serveur, sinon React signale une erreur d’hydratation et redessine la page. Sans navigateur ici :
// on rend deux fois, sans puis avec un navigateur simulé (session, lien, brouillon, thème sombre).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

const require = createRequire(import.meta.url);
const css: unknown = new Proxy({}, { get: (_t, key) => (key === "__esModule" ? undefined : key === "default" ? css : String(key)) });
require.extensions[".css"] = (module: { exports: unknown }) => { module.exports = css; };
const { ThemeProvider } = require("../../components/app/theme-provider.tsx");
const { default: CourantApp } = require("../../components/courant-app.tsx");
const { PublicInfoPage, INFO_ROUTES } = require("../../components/role/public-site.tsx");
const { AccountDeletionPage } = require("../../components/role/account-deletion-page.tsx");
const { syncBootWait } = require("../../components/app/boot-cover.ts");

const g = globalThis as Record<string, unknown>;
function inBrowser<T>(run: () => T): T {
  const toggled: [string, boolean][] = [];
  const store = { getItem: () => '{"category":"panne","x":1}', setItem() {}, removeItem() {}, key: () => null, length: 1 };
  const window = {
    location: { hash: "#detail/abc", search: "?payment=success", href: "https://site-qa.invalid/?payment=success#detail/abc", origin: "https://site-qa.invalid", pathname: "/", assign() {} },
    localStorage: store, sessionStorage: store, innerWidth: 390, history: { replaceState() {} },
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    navigator: { userAgent: "iPhone", onLine: false, standalone: true, serviceWorker: {} },
    addEventListener() {}, removeEventListener() {},
  };
  const before = Object.getOwnPropertyDescriptor(g, "navigator");
  Object.assign(g, { window, localStorage: store, sessionStorage: store, document: {
    cookie: "sb-domdepannage-auth-token=x", addEventListener() {}, removeEventListener() {},
    documentElement: { dataset: { uiTheme: "dark" }, getAttribute: () => "dark", setAttribute() {}, toggleAttribute: (name: string, on: boolean) => toggled.push([name, on]) },
  } });
  Object.defineProperty(g, "navigator", { value: window.navigator, configurable: true });
  try {
    // The simulated browser really is seen by the modules under test.
    syncBootWait();
    assert.deepEqual(toggled, [["data-boot-wait", true]]);
    return run();
  } finally {
    for (const key of ["window", "document", "localStorage", "sessionStorage"]) delete g[key];
    if (before) Object.defineProperty(g, "navigator", before); else delete g.navigator;
  }
}
const html = (element: unknown) => renderToString(createElement(ThemeProvider, null, element as never));

test("accueil : même premier rendu sur le serveur et dans le navigateur d’une personne connectée", () => {
  const server = html(createElement(CourantApp));
  assert.equal(inBrowser(() => html(createElement(CourantApp))), server);
  // The cover comes first and the home follows it as a sibling: the rule of app/globals.css applies.
  assert.match(server, /^(?:<link [^>]*>)*<div class="page-loader boot boot-cover" role="status">.*?<\/div><div/);
  assert.equal(server.match(/<h1/g)?.length, 1);
  assert.equal(server.match(/id="main"/g)?.length, 1, "one target for « Aller au contenu »");
});

test("pages d’information et suppression de compte : même premier rendu, un h1, un <main id=\"main\">", () => {
  const pages = [...Object.keys(INFO_ROUTES).map((view) => createElement(PublicInfoPage, { view })), createElement(AccountDeletionPage)];
  for (const [index, page] of pages.entries()) {
    const server = html(page);
    assert.equal(inBrowser(() => html(page)), server, `page ${index}`);
    assert.equal(server.match(/<h1/g)?.length, 1, `page ${index}`);
    assert.equal(server.match(/<main[^>]* id="main"/g)?.length, 1, `page ${index}`);
  }
});

test("formulaire de compte : le titre passé en h1 garde la taille de l’ancien h2, petits écrans compris", () => {
  const rules = readFileSync("components/role/public-forms.module.css", "utf8");
  assert.equal(rules.match(/\.authSkin h1,\s*\.authSkin h2 \{/g)?.length, 2, "base rule and ≤ 640 px rule");
  assert.doesNotMatch(rules, /\.requestSkin h1,\s*\.authSkin h1/);
});

test("suppression de compte : le chemin annoncé est celui de l’application mobile, dans l’en-tête et le pied du site", () => {
  const page = html(createElement(AccountDeletionPage));
  assert.match(page, /ouvrez « Profil », puis « Supprimer mon compte », activez la confirmation et validez\./);
  assert.match(page, /<header[\s\S]*<main[\s\S]*<footer/);
  // The labels really exist in the mobile application.
  assert.match(readFileSync("apps/mobile/src/app/(espace)/profil.tsx", "utf8"), /label="Supprimer mon compte"/);
  assert.match(readFileSync("apps/mobile/src/app/mes-donnees.tsx", "utf8"), /disabled=\{sending \|\| !confirmed\}/);
});
