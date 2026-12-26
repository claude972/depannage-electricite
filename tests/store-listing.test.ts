// Fiches des stores (apps/mobile/store) : longueurs imposées par Apple et Google, aucune promesse
// interdite sur le site public, déclaration Apple identique au manifeste de app.json.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { forbiddenClaims } from "../components/role/public-lists";

const STORE = "apps/mobile/store";
const read = (file: string) => readFileSync(`${STORE}/${file}`, "utf8");
const apple = read("fiche-app-store.md"), google = read("fiche-google-play.md");
/** Premier bloc à recopier sous un titre de la fiche. */
function block(source: string, title: string): string {
  const section = source.split(/^## /m).find((part) => part.startsWith(title));
  const text = section?.match(/```text\n([\s\S]*?)\n```/)?.[1];
  assert.ok(text, title);
  return text;
}
const bytes = (value: string) => Buffer.byteLength(value, "utf8");

test("textes des fiches : dans les limites d’Apple et de Google", () => {
  for (const [source, title, max] of [
    [apple, "Nom", 30], [apple, "Sous-titre", 30], [apple, "Texte promotionnel", 170], [apple, "Description", 4000],
    [google, "Nom de l’application", 30], [google, "Description courte", 80], [google, "Description complète", 4000],
  ] as const) {
    const length = block(source, title).length;
    assert.ok(length >= 2 && length <= max, `${title} : ${length} / ${max}`);
  }
  // Apple compte les mots-clés et les notes en octets ; chaque mot-clé dépasse deux caractères.
  const keywords = block(apple, "Mots-clés");
  assert.ok(bytes(keywords) <= 100, `mots-clés : ${bytes(keywords)} octets`);
  const words = keywords.split(",");
  for (const word of words) assert.ok(word.length > 2 && word === word.trim(), word);
  assert.equal(new Set(words).size, words.length);
  assert.ok(bytes(block(apple, "Notes pour la revue")) <= 4000);
  assert.equal(block(google, "Description complète"), block(apple, "Description"));
});

test("textes des fiches : ni promesse ni coordonnée inventée, ni mention d’un autre store chez Apple", () => {
  const texts = ["Nom", "Sous-titre", "Texte promotionnel", "Description", "Mots-clés"].map((title) => block(apple, title));
  texts.push(block(google, "Nom de l’application"), block(google, "Description courte"));
  for (const text of texts) {
    assert.deepEqual(forbiddenClaims(text), [], text.slice(0, 60));
    assert.doesNotMatch(text, /android|google|play store|gratuit/i);
  }
});

test("dossier des stores : aucun mot de passe ni adresse e-mail", () => {
  for (const file of readdirSync(STORE).filter((name) => name.endsWith(".md"))) {
    assert.doesNotMatch(read(file), /(?:mot de passe|password)\s*[:=]\s*\S|[\w.+-]+@[\w-]+\.[a-z]{2,}/i, file);
  }
});

test("confidentialité Apple : la fiche et le manifeste de l’application déclarent les mêmes données", () => {
  const manifest = JSON.parse(readFileSync("apps/mobile/app.json", "utf8")).expo.ios.privacyManifests;
  type Item = { NSPrivacyCollectedDataType: string; NSPrivacyCollectedDataTypeLinked: boolean; NSPrivacyCollectedDataTypeTracking: boolean };
  const items: Item[] = manifest.NSPrivacyCollectedDataTypes;
  const table = read("confidentialite-apple.md").split("## Types de données à cocher")[1].split("\n## ")[0];
  const listed = [...table.matchAll(/\| `(\w+)` \|/g)].map((match) => match[1]);
  assert.deepEqual(listed.sort(), items.map((item) => item.NSPrivacyCollectedDataType.replace("NSPrivacyCollectedDataType", "")).sort());
  assert.ok(items.every((item) => item.NSPrivacyCollectedDataTypeLinked && !item.NSPrivacyCollectedDataTypeTracking));
  assert.equal(manifest.NSPrivacyTracking, false);
});

test("images Google Play : icône 512 × 512, image de présentation 1024 × 500 en JPEG", () => {
  const icon = readFileSync(`${STORE}/icone-google-play.png`);
  assert.deepEqual([icon.readUInt32BE(16), icon.readUInt32BE(20)], [512, 512]);
  assert.ok(icon.length <= 1024 * 1024);
  const banner = readFileSync(`${STORE}/banniere-google-play.jpg`);
  // Marqueur SOF0 ou SOF2 d’un JPEG : hauteur puis largeur, sur deux octets chacune.
  const frame = banner.findIndex((byte, index) => byte === 0xff && [0xc0, 0xc2].includes(banner[index + 1]));
  assert.ok(frame > 0);
  assert.deepEqual([banner.readUInt16BE(frame + 7), banner.readUInt16BE(frame + 5)], [1024, 500]);
});

/** Fichiers .ts et .tsx d’un dossier, réunis en un seul texte. */
function sources(folder: string): string {
  return readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((name) => /\.tsx?$/.test(name))
    .map((name) => readFileSync(`${folder}/${name}`, "utf8")).join("\n");
}

test("notes de revue : chaque libellé cité existe dans l’application", () => {
  const code = sources("apps/mobile/src") + readFileSync("shared/booking-address.ts", "utf8");
  const notes = block(apple, "Notes pour la revue") + block(google, "Accès pour les examinateurs");
  const labels = new Set([...notes.matchAll(/"([^"]+)"/g)].map((match) => match[1].replaceAll("'", "’")));
  assert.ok(labels.size >= 15);
  // Le libellé doit être une chaîne ou un texte entier de l’écran, pas un morceau de phrase.
  for (const label of labels) assert.ok(["'", '"', "`", ">"].some((open) => code.includes(open + label + (open === ">" ? "<" : open))), label);
});

test("adresses déclarées aux stores : les pages existent sur le site", () => {
  const paths = new Set([...(apple + google + read("securite-donnees-google.md")).matchAll(/<domaine définitif>\/([a-z-]+)/g)].map((match) => match[1]));
  assert.deepEqual([...paths].sort(), ["confidentialite", "suppression-compte"]);
  for (const path of paths) assert.ok(readdirSync(`app/${path}`).includes("page.tsx"), path);
});

test("demande sans compte : la fiche annonce le code par SMS tant que l’application le propose", () => {
  assert.match(readFileSync("apps/mobile/src/components/phone-challenge.tsx", "utf8"), /requestPhoneCode/);
  assert.match(block(apple, "Description"), /un compte ou, quand ce service est ouvert, un code reçu par SMS/);
  assert.match(read("securite-donnees-google.md"), /Comment crée-t-on un compte[^\n]*mot de passe[^\n]*code reçu par SMS/);
});
