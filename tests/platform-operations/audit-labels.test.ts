import assert from "node:assert/strict";
import test from "node:test";
import { auditActionLabel, isSensitiveAction } from "../../lib/features/platform-operations/audit-labels";

test("FIN-06: a settlement entry that could not be written is named in the journal and filtered as sensitive", () => {
  assert.deepEqual(auditActionLabel("settlement_entry_failed"), { label: "Écriture de règlement non enregistrée (à rapprocher)", code: "settlement_entry_failed", known: true });
  assert.equal(isSensitiveAction("settlement_entry_failed"), true);
  assert.equal(auditActionLabel("reconciliation_run").known, true);
});

test("R-FIN-15: a settlement left out by a session conflict is named in the journal and filtered as sensitive", () => {
  assert.deepEqual(auditActionLabel("settlement_entry_conflict"), { label: "Règlement non inscrit : session déjà liée à une autre écriture", code: "settlement_entry_conflict", known: true });
  assert.equal(isSensitiveAction("settlement_entry_conflict"), true);
});

test("lot paiement : chaque action écrite au journal a son libellé et compte comme sensible", () => {
  for (const code of ["external_refund_observed", "checkout_recheck_requested", "finance_hold_capture_requested", "stripe_mode_changed"]) {
    assert.equal(auditActionLabel(code).known, true, code);
    assert.equal(isSensitiveAction(code), true, code);
  }
});
