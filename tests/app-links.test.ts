import assert from "node:assert/strict";
import test from "node:test";
import { androidAssociation, appleAssociation, associationResponse, dossierRedirect } from "../lib/features/app-links";

const print = Array.from({ length: 32 }, () => "AB").join(":");
const env = { APPLE_TEAM_ID: "ABCDE12345", APP_STORE_IDENTIFIER: "com.exemple.application", ANDROID_CERT_SHA256: print };

test("liens universels : rien n’est publié tant qu’un identifiant manque ou est mal formé", async () => {
  for (const patch of [{ APPLE_TEAM_ID: undefined }, { APPLE_TEAM_ID: "court" }, { APP_STORE_IDENTIFIER: "" }]) assert.equal(appleAssociation({ ...env, ...patch }), null);
  for (const patch of [{ ANDROID_CERT_SHA256: undefined }, { ANDROID_CERT_SHA256: "AB:CD" }, { ANDROID_CERT_SHA256: `${print},x` }, { APP_STORE_IDENTIFIER: undefined }]) assert.equal(androidAssociation({ ...env, ...patch }), null);
  assert.equal(associationResponse(null).status, 404);
});

test("liens universels : seuls les dossiers sont confiés à l’application", async () => {
  const response = associationResponse(appleAssociation(env));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await response.json(), { applinks: { details: [{ appIDs: ["ABCDE12345.com.exemple.application"], components: [{ "/": "/dossier/*" }] }] } });
  assert.deepEqual(androidAssociation(env)?.[0].target, { namespace: "android_app", package_name: "com.exemple.application", sha256_cert_fingerprints: [print] });
});

test("sans l’application, le lien ouvre le dossier sur le site, jamais une autre adresse", () => {
  const id = "10000000-0000-4000-8000-000000000001";
  assert.equal(dossierRedirect(id).headers.get("location"), `/#detail/${id}`);
  for (const wrong of ["", "..", "//evil.example", "x"]) assert.equal(dossierRedirect(wrong).headers.get("location"), "/");
});
