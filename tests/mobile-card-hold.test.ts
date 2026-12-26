// paiement.10 — a dossier booked with a card hold is not offered the classic card payment on mobile.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("paiement.10 : mobile, dossier avec empreinte ⇒ renvoi vers le site au lieu de « Régler par carte »", () => {
  const screen = readFileSync(new URL("../apps/mobile/src/app/dossier/[id].tsx", import.meta.url), "utf8");
  // Lecture du mode réservé, pour le titulaire du dossier seulement (annulation et règlement).
  assert.match(screen, /id&&token&&owner&&job&&\[[^\]]*'completed'\]\.includes\(job\.status\)\?'\/api\/bookings\/status\?intervention_id='\+id:null/);
  assert.match(screen, /payment\.method==='card_hold'/);
  const hold = screen.indexOf("payment.method==='card_hold' ? <>"), pay = screen.indexOf("'Régler par carte'");
  assert.ok(hold > 0 && hold < pay, "le renvoi vers le site remplace le bouton de paiement");
  assert.match(screen, /Finalisez ce règlement sur le site/);
  assert.match(screen, /openPortal\('\/#detail\/'\+id\)/);
  assert.doesNotMatch(screen, /bookings\/settlement/, "aucune capture depuis le mobile");
});
