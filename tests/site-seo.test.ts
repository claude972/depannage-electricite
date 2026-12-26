// Référencement (usage.1, cahier.7) : fermé par défaut, ouvert par le seul réglage SITE_INDEXABLE=true.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import sharp from "sharp";
import robots from "../app/robots";
import sitemap from "../app/sitemap";
import { faqLd, ldScript, organizationLd, serviceLd, siteIndexable } from "../lib/site-seo";
import { SERVICES } from "../components/role/public-service-catalog";
import { VALIDATED_OPERATOR as V } from "../shared/commercial-facts";

function withEnv(values: Record<string, string | undefined>, run: () => void) {
  const before = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  const apply = (v: Record<string, string | undefined>) => { for (const [k, x] of Object.entries(v)) if (x === undefined) delete process.env[k]; else process.env[k] = x; };
  try { apply(values); run(); } finally { apply(before); }
}
const APP = "https://site-qa.invalid";

test("fermé par défaut : noindex lisible, plan du site vide, jamais « Disallow: / »", () => {
  for (const value of [undefined, "", "false", "1", "TRUE"]) withEnv({ SITE_INDEXABLE: value, NEXT_PUBLIC_APP_URL: APP }, () => {
    assert.equal(siteIndexable(), false, String(value));
    assert.deepEqual(sitemap(), []);
    assert.deepEqual(robots(), { rules: { userAgent: "*", allow: "/", disallow: "/api/" } });
  });
});

test("ouvert : pages publiques seulement, chacune avec une vraie route", () => {
  withEnv({ SITE_INDEXABLE: "true", NEXT_PUBLIC_APP_URL: APP }, () => {
    assert.equal(robots().sitemap, `${APP}/sitemap.xml`);
    const paths = sitemap().map(({ url }) => { assert.ok(url.startsWith(APP)); return url.slice(APP.length); });
    assert.equal(new Set(paths).size, paths.length);
    assert.equal(paths.filter((p) => p.startsWith("/prestations/")).length, SERVICES.length);
    for (const path of paths) assert.ok(existsSync(`app${path.startsWith("/prestations/") ? "/prestations/[slug]" : path === "/" ? "" : path}/page.tsx`), path);
    assert.ok(!paths.some((p) => /suivi|auth|suppression|api/.test(p)));
  });
  for (const file of ["suivi/page", "suppression-compte/page", "auth/reset-password/layout", "not-found"]) assert.match(readFileSync(`app/${file}.tsx`, "utf8"), /robots: NOINDEX/, file);
});

test("le réglage atteint la construction de l’image, fermé sans valeur", () => {
  const docker = readFileSync("serveur/Dockerfile", "utf8");
  assert.ok(docker.indexOf("ARG SITE_INDEXABLE=false") < docker.indexOf("npm run build"), "declared before the build");
  assert.match(readFileSync("serveur/compose.yaml", "utf8"), /SITE_INDEXABLE: \$\{SITE_INDEXABLE:-false\}/);
});

test("données structurées : faits validés seulement, balise impossible à fermer", () => {
  const organization = JSON.stringify(organizationLd());
  assert.ok(organization.includes(V.siren));
  assert.doesNotMatch(organization + JSON.stringify(SERVICES.map(serviceLd)), /telephone|openingHours|aggregateRating|review|price/i);
  assert.equal(ldScript(faqLd([{ question: "</script>", answer: "a" }])).__html.includes("</script>"), false);
});

test("image de partage : 1200×630", async () => {
  const { width, height } = await sharp("public/brand/partage.png").metadata();
  assert.deepEqual([width, height], [1200, 630]);
});
