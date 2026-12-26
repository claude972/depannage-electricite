// Accueil servi complet (usage.2) : HTML du serveur, couverture de démarrage, titres d’onglet.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { loadModule } from "../documents/harness";
import { BOOT_WAIT_SCRIPT, bootWaits } from "../../components/app/boot-cover";
import { viewTitle } from "../../components/app/view-titles";
import { PublicPhoto } from "../../components/role/public-photo";
import { SERVICE_PHOTOS } from "../../components/role/public-service-catalog";
import { PUBLIC_ADVICE } from "../../shared/public-advice";
import { SITE_TITLE } from "../../lib/brand";

const theme = loadModule("components/app/theme-provider.tsx") as { ThemeProvider: unknown };
const app = loadModule("components/courant-app.tsx", { "../app/theme-provider": theme, "./theme-provider": theme, "./app/theme-provider": theme }) as { default: unknown };

test("accueil : le HTML du serveur contient le titre et les textes, précédés de l’indicateur masquable", () => {
  const html = renderToString(createElement(theme.ThemeProvider as never, null, createElement(app.default as never)));
  assert.equal(html.match(/<h1/g)?.length, 1);
  assert.match(html, /^(?:<link [^>]*>)*<div class="page-loader boot boot-cover" role="status">/);
  assert.ok(html.replace(/<[^>]+>/g, " ").length > 2000, "real content, not only « Chargement… »");
  const css = readFileSync("app/globals.css", "utf8");
  assert.match(css, /html:not\(\[data-boot-wait\]\) \.boot-cover,\s*html\[data-boot-wait\] \.boot-cover ~ \* \{\s*display: none !important;/);
});

test("script du <head> : même décision que bootWaits, avant le premier affichage", () => {
  const cases: [string, string, string, boolean][] = [
    ["", "", "", false],
    ["#", "", "theme=light", false],
    ["", "?utm_source=x&repayment=1", "autre=sb-x-auth-token", false],
    ["#detail/1", "", "", true],
    ["", "?payment=pending&intervention=1", "", true],
    ["", "?booking_request_id=1&booking_return=success", "", true],
    ["", "?auth=confirmed", "", true],
    ["", "", "a=1; sb-domdepannage-auth-token=x", true],
    ["", "", "sb-domdepannage-auth-token.0=x", true],
    ["", "", "sb-domdepannage-auth-token-code-verifier=x", false],
  ];
  for (const [hash, search, cookie, expected] of cases) {
    const label = `${hash}|${search}|${cookie}`;
    assert.equal(bootWaits(hash, search, cookie), expected, label);
    const set: string[] = [];
    vm.runInNewContext(BOOT_WAIT_SCRIPT, { window: { location: { hash, search } }, document: { cookie, documentElement: { setAttribute: (n: string) => set.push(n) } } });
    assert.deepEqual(set, expected ? ["data-boot-wait"] : [], label);
  }
  assert.ok(!BOOT_WAIT_SCRIPT.includes("</"), "cannot close its own tag");
});

test("titres d’onglet : une vue, un titre, sans numéro de dossier ; l’accueil garde le titre du site", () => {
  assert.equal(viewTitle("home", null), SITE_TITLE);
  assert.equal(viewTitle("auth", null, "signup"), "Créer un compte — DomDépannage");
  assert.equal(viewTitle("requests", "client"), "Mes demandes — DomDépannage");
  assert.equal(viewTitle("requests", "manager"), "Interventions — DomDépannage");
  assert.equal(viewTitle("detail", "client"), "Intervention — DomDépannage");
});

test("photos publiques : copies légères présentes, JPEG en secours, différées sauf l’image principale", () => {
  for (const src of [...Object.values(SERVICE_PHOTOS).map((p) => p.src), ...PUBLIC_ADVICE.map((a) => a.image)])
    for (const width of [480, 960]) assert.ok(existsSync(`public${src.replace(".jpg", `-${width}.webp`)}`), `${src} ${width}`);
  const photo = (props: object) => renderToString(createElement(PublicPhoto, { src: "/home/section-outlet.jpg", sizes: "96px", width: 1, height: 1, ...props }));
  assert.match(photo({}), /srcSet="\/home\/section-outlet-480\.webp 480w, \/home\/section-outlet-960\.webp 960w" sizes="96px" loading="lazy" src="\/home\/section-outlet\.jpg"/);
  assert.doesNotMatch(photo({ priority: true }), /lazy/);
});
