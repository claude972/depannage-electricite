import assert from "node:assert/strict";
import test from "node:test";
import { SENSITIVE_DOSSIER_CODES, auditActionLabel, isSensitiveAction } from "../../lib/features/platform-operations/audit-labels";

test("FIN-06: a settlement entry that could not be written is named in the journal and filtered as sensitive", () => {
  assert.deepEqual(auditActionLabel("settlement_entry_failed"), { label: "Écriture de règlement non enregistrée (à rapprocher)", code: "settlement_entry_failed", known: true });
  assert.equal(isSensitiveAction("settlement_entry_failed"), true);
  assert.equal(auditActionLabel("reconciliation_run").known, true);
});

test("R-FIN-15: a settlement left out by a session conflict is named in the journal and filtered as sensitive", () => {
  assert.deepEqual(auditActionLabel("settlement_entry_conflict"), { label: "Règlement non inscrit : session déjà liée à une autre écriture", code: "settlement_entry_conflict", known: true });
  assert.equal(isSensitiveAction("settlement_entry_conflict"), true);
});

test("p3.o3 / p5.11: a reopened application and the three attribution acts are named in the journal", () => {
  const user = "11111111-1111-4111-8111-111111111111";
  assert.deepEqual(auditActionLabel(`artisan_application_reopened:${user}`), { label: "Candidature d’artisan rouverte", code: "artisan_application_reopened", known: true });
  assert.equal(isSensitiveAction(`artisan_application_reopened:${user}`), true);
  assert.ok(SENSITIVE_DOSSIER_CODES.includes("artisan_application_reopened"));
  assert.equal(auditActionLabel("admin_reassigned", null, { change: "assigned" }).label, "Artisan attribué par l’administration");
  assert.equal(auditActionLabel("admin_reassigned", null, { change: "unassigned" }).label, "Dossier remis en attente par l’administration");
  assert.equal(auditActionLabel("admin_reassigned", null, {}).label, "Attribution d’artisan modifiée par l’administration");
});
