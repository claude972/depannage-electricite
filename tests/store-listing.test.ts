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

test("images Google Play : icône 512 × 512", () => {
  const icon = readFileSync(`${STORE}/icone-google-play.png`);
  assert.deepEqual([icon.readUInt32BE(16), icon.readUInt32BE(20)], [512, 512]);
  assert.ok(icon.length <= 1024 * 1024);
});
