// Finance safety (ROOT mission): F1 admin text points to the real finance space; F2 no invented
// preview amount; F3 explicit confirmation with a frozen payload for invoice / credit note /
// commission rate, idempotent request_id kept; F4 ledger basis allowlist, provider ids hidden.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { loadModule } from "../documents/harness";
import type * as View from "../../components/features/platform-operations/platform-finance-view";

const { money } = loadModule("components/features/platform-operations/shared.tsx") as { money: (c: number) => string };
const view = loadModule("components/features/platform-operations/platform-finance-view.tsx") as unknown as typeof View;
const src = readFileSync("components/features/platform-operations/platform-finance-view.tsx", "utf8");
const admin = readFileSync("components/role/admin-space.tsx", "utf8");
const render = (node: unknown) => renderToString(node as never).replaceAll("<!-- -->", "");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const same = (a: unknown, b: unknown, msg = "") => assert.equal(JSON.stringify(a), JSON.stringify(b), msg);
const PAY = "30000000-0000-4000-8000-000000000031";

test("F1 : plus de « aucune facture… Stripe seule pièce » ; lien factuel vers l’espace Finance plateforme", () => {
  assert.doesNotMatch(admin, /aucune facture ni avoir n’est généré|seule pièce disponible|règlements Stripe ci-dessus font foi/);
  assert.match(admin, /<a(?: [^>]+)? href="#platform-finance"(?: [^>]+)?>Factures, avoirs et registre : espace Finance plateforme<\/a>/);
});

test("F2 : prêt mais montants absents / non sûrs ⇒ erreur bloquante, pas d’« Émettre », jamais 0,00 €", () => {
  const ready = (preview: Record<string, unknown>) => render(createElement(view.ReadinessResult, { readiness: { ready: true, missing: [], preview } as never, paymentId: PAY, busy: false, onIssue() {}, onRecheck() {} }));
  for (const preview of [{}, { total_cents: null, tax_cents: 0, subtotal_cents: 0 }, { total_cents: 1.5, tax_cents: 0, subtotal_cents: 1 }, { total_cents: 2 ** 53, tax_cents: 0, subtotal_cents: 0 }, { total_cents: 0, tax_cents: 0, subtotal_cents: 0 }, { total_cents: "100", tax_cents: 0, subtotal_cents: 100 }]) {
    const html = ready(preview);
    assert.match(text(html), /Montants de l’aperçu indisponibles : vérifiez à nouveau\./, JSON.stringify(preview));
    assert.match(html, />Vérifier les conditions</);
    assert.doesNotMatch(html, />Émettre</);
    assert.doesNotMatch(text(html), /0,00/);
    assert.equal(view.previewAmounts(preview as never), null);
  }
  const ok = ready({ total_cents: 24000, tax_cents: 4000, subtotal_cents: 20000 });
  assert.match(ok, />Émettre</);
  for (const v of [24000, 4000, 20000]) assert.ok(text(ok).includes(money(v).replace(/\s+/g, " ")), money(v));
  assert.doesNotMatch(src, /preview\.\w+_cents \?\? 0/); // aucun montant substitué
  // Non prêt : motifs traduits, jamais d’« Émettre ».
  const missing = render(createElement(view.ReadinessResult, { readiness: { ready: false, missing: ["platform_issuer", "platform_commission_vat_rate"], preview: {} } as never, paymentId: PAY, busy: false, onIssue() {}, onRecheck() {} }));
  assert.match(text(missing), /Émission impossible.*émetteur plateforme non configuré.*taux de TVA de commission non configuré/);
  assert.doesNotMatch(missing, />Émettre</);
});

test("F3 : confirmation explicite, charge utile figée, cible exacte affichée ; annulée par toute modification", () => {
  const payload = { request_id: "10000000-0000-4000-8000-000000000001", basis: "service" as const, payment_id: PAY };
  const c = view.openConfirmation(payload, view.issueSummary("service", PAY, { total_cents: 24000, tax_cents: 4000, subtotal_cents: 20000 }))!;
  payload.payment_id = "changed"; // la source change après ouverture
  same(c.payload, { request_id: "10000000-0000-4000-8000-000000000001", basis: "service", payment_id: PAY });
  assert.ok(Object.isFrozen(c.payload));
  assert.throws(() => { (c.payload as { payment_id: string }).payment_id = "x"; });
  same(c.summary, ["Base : Prestation (émetteur : artisan)", `Paiement : ${PAY}`, `TTC ${money(24000)} · TVA ${money(4000)} · HT ${money(20000)}`]);
  const box = render(createElement(view.ConfirmBox, { title: "Confirmer l’émission de la facture", summary: c.summary, confirmLabel: "Confirmer l’émission", busy: false, onConfirm() {}, onCancel() {} }));
  assert.match(box, /role="alertdialog" aria-label="Confirmer l’émission de la facture"/);
  assert.match(text(box), new RegExp(`Paiement : ${PAY}`));
  assert.match(box, /data-finance-confirm-ok="">Confirmer l’émission</);
  // Les trois actions passent par une confirmation (aucun appel direct depuis le formulaire).
  for (const [command, label] of [["issueInvoice", "Confirmer l’émission"], ["issueCreditNote", "Confirmer l’avoir"], ["setSetting", "Confirmer le taux"]] as const) {
    const calls = [...src.matchAll(new RegExp(`ctx\\.client\\.command\\.${command}\\(`, "g"))].map((m) => m.index!);
    for (const at of calls) {
      const window = src.slice(Math.max(0, at - 600), at);
      if (command === "setSetting" && !/commission_bps|rateConfirm/.test(window)) continue; // émetteur : hors périmètre F3
      assert.ok(/onConfirm=\{\(\) => ctx\.act\(\(\) => ctx\.client\.command\./.test(src.slice(at - 60, at + 30)), `${command} uniquement depuis onConfirm`);
    }
    assert.match(src, new RegExp(`confirmLabel="${label}"`));
  }
  // Toute modification d’un champ annule la confirmation ouverte.
  assert.match(src, /const onInput = \(next: \{ basis\?: typeof basis; paymentId\?: string \}\) => \{ setConfirm\(null\);/);
  for (const setter of ["setInvoiceId", "setAmount", "setReason"]) assert.match(src, new RegExp(`const ${setter} = \\(v: string\\) => \\{ setConfirm\\(null\\);`));
  assert.match(src, /const setRate = \(v: string\) => \{ setRateConfirm\(null\);/);
  // request_id : celui du formulaire (même clé en cas de nouvel essai) ; renouvelé seulement après succès.
  for (const form of ["issueInvoice", "issueCreditNote"]) {
    const at = src.indexOf(`ctx.client.command.${form}({ ...confirm.payload })`);
    assert.ok(at > 0, form);
    assert.match(src.slice(at, at + 260), /setRequestId\(newRequestId\(\)\)/);
  }
  assert.match(src, /openConfirmation\(\{ request_id: requestId, basis: bound\.basis, payment_id: bound\.payment_id \}/);
  assert.match(src, /openConfirmation\(\{ request_id: requestId, invoice_id, amount_cents: cents\.cents, reason: reason\.trim\(\) \}/);
});

test("F4 : base du registre = clés métier autorisées en français ; inconnues comptées ; aucun identifiant fournisseur", () => {
  const r = view.ledgerBasisRows({ source: "payments", paid_at: "2026-11-01T10:00:00Z", quote_id: "10000000-0000-4000-8000-000000000099", rate_source: "platform_setting", bps: 1000, setting_version: 3, gross_cents: 24000, tax_included: true, provider_reference: "pi_123", session_id: "cs_live_abc", event_type: "checkout.session.completed", event_id: "evt_1", provider_status: "succeeded", mystery: "x" });
  same(r.rows.map((x) => x.label), ["Origine", "Réglé le", "Devis", "Origine du taux", "Taux", "Version du paramètre", "Montant de base", "TVA incluse"]);
  assert.equal(r.rows.find((x) => x.label === "Taux")!.value, "10.00 %");
  assert.equal(r.rows.find((x) => x.label === "Origine")!.value, "règlement enregistré");
  assert.equal(r.hidden, 6);
  const html = render(createElement(view.LedgerBasis, { basis: { source: "provider_event", provider_reference: "pi_123", session_id: "cs_live_abc", amount_cents: 500 } }));
  assert.match(text(html), /Origine : confirmé par le prestataire de paiement/);
  assert.match(text(html), /2 autres détails non affichés/);
  assert.doesNotMatch(html, /pi_123|cs_live|provider_reference|session_id/);
  // Valeur inattendue d’une clé connue : non affichée brute.
  same(view.ledgerBasisRows({ source: "<script>", bps: "10" }), { rows: [], hidden: 2 });
  assert.doesNotMatch(src, /external_event_id && <div>/);
  assert.doesNotMatch(src, /Object\.entries\(e\.basis\)\.map/);
});

test("F2: an inconsistent preview (HT + TVA ≠ TTC) blocks; consistent ones (incl. TVA 0) pass", () => {
  const { previewAmounts } = view;
  assert.equal(previewAmounts({ total_cents: 100, tax_cents: 100, subtotal_cents: 100 } as never), null, "100 + 100 ≠ 100");
  assert.equal(previewAmounts({ total_cents: 12000, tax_cents: 2000, subtotal_cents: 9000 } as never), null);
  // vm-loaded module (other realm): compare by value.
  assert.equal(JSON.stringify(previewAmounts({ total_cents: 12000, tax_cents: 2000, subtotal_cents: 10000 } as never)), JSON.stringify({ total_cents: 12000, tax_cents: 2000, subtotal_cents: 10000 }));
  assert.equal(JSON.stringify(previewAmounts({ total_cents: 5000, tax_cents: 0, subtotal_cents: 5000 } as never)), JSON.stringify({ total_cents: 5000, tax_cents: 0, subtotal_cents: 5000 }), "TVA 0 valid");
  assert.equal(previewAmounts({ total_cents: 0, tax_cents: 0, subtotal_cents: 0 } as never), null, "total must be > 0");
});

test("F3: the confirmation payload is cloned and RECURSIVELY frozen (nested objects too)", () => {
  const { openConfirmation } = view;
  const input = { request_id: "r1", amount_cents: 100, nested: { basis: "commission" } };
  const c = openConfirmation(input, ["x"])!;
  input.nested.basis = "changed";
  assert.equal((c.payload as typeof input).nested.basis, "commission", "clone: input mutation doesn't leak");
  assert.equal(Object.isFrozen(c.payload), true);
  assert.equal(Object.isFrozen((c.payload as typeof input).nested), true, "nested frozen");
});

test("F4: inherited names as label VALUES (« __proto__ », « constructor », « toString ») are hidden, never rendered or crashing", () => {
  for (const bad of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    const r = view.ledgerBasisRows({ source: bad, rate_source: bad });
    assert.ok(r.rows.every((row) => typeof row.value === "string" && !row.value.includes("function") && row.value !== "[object Object]"), bad);
    assert.equal(r.rows.some((row) => row.label === "Origine" || row.label === "Origine du taux"), false, `${bad} not shown as a label`);
  }
});

test("p6.2 : le taux se saisit en pourcentage, plafonné à 50 %, et la confirmation dit ce qui change", () => {
  same(view.commissionRateBps("12,5"), { ok: true, bps: 1250 });
  same(view.commissionRateBps(" 50 % "), { ok: true, bps: 5000 });
  assert.equal(view.commissionRateBps("50,01").ok, false);
  assert.equal(view.commissionRateBps("1000").ok, false, "l’ancienne saisie en points de base est refusée");
  for (const bad of ["", "abc", "-1", "1,234"]) assert.equal(view.commissionRateBps(bad).ok, false, bad);
  const lines = view.commissionSummary(3000, 1200, 1200).join(" ");
  assert.match(lines, /Nouveau taux : 30 %/);
  assert.match(lines, /Taux actuel : 12 %/);
  assert.match(lines, /écart avec le taux actuel est important/);
  assert.match(lines, /paiements par carte reste de 12 %/);
});

test("p6.7 / donnees.13 : la personne à facturer est nommée ; la mention de TVA absente est signalée sans bloquer", () => {
  const subject = { subject_kind: "profile" as const, subject_id: PAY, name: "Lina Volcy", suggested_address: "1 rue X", recorded: false };
  const missing = render(createElement(view.ReadinessResult, { readiness: { ready: false, missing: ["billing_contact"], preview: { billing_subject: subject } }, paymentId: PAY, busy: false, onIssue() {}, onRecheck() {}, onBilling() {} }));
  assert.match(text(missing), /coordonnées de facturation manquantes : Lina Volcy/);
  assert.match(missing, /data-finance-billing-subject/);
  const warned = render(createElement(view.ReadinessResult, { readiness: { ready: true, missing: [], warnings: ["vat_exemption_note_missing"], preview: { total_cents: 100, tax_cents: 0, subtotal_cents: 100, billing_subject: null } }, paymentId: PAY, busy: false, onIssue() {}, onRecheck() {} }));
  assert.match(warned, /data-finance-vat-warning/);
  assert.match(text(warned), /Émettre/);
});

test("le registre distingue le taux historique du paiement et celui de l’empreinte",()=>{
  for(const [key, wording] of [["checkout_snapshot",/paiement en ligne/],["hold_snapshot",/empreinte bancaire/]] as const) {
    const row=view.ledgerBasisRows({rate_source:key,bps:1000});
    assert.match(row.rows[0].value,wording);
    assert.equal(row.rows[1].value,"10.00 %");
  }
  assert.doesNotMatch(src,/le taux appliqué est celui des paramètres|Au taux \$\{\(r.commission_setting/);
});

test("seule la facture de commission dispose du sélecteur espèces avec débit confirmé, sans frais SEPA", async()=>{
  const job="20000000-0000-4000-8000-000000000001";
  const calls:string[]=[];
  const row={payment_id:PAY,intervention_id:job,amount_cents:1500,paid_at:"2026-12-27T14:00:00Z"};
  const result=await view.readCashInvoicePayments(async path=>{calls.push(path);return {payments:[row]};});
  same(calls,["/api/artisan-dues?invoice=1"]);
  assert.equal(result[0].id,PAY);
  assert.match(result[0].label,/INT-200000.*15,00.*hors frais SEPA/);
  assert.ok(!result[0].label.includes(PAY));
  for (const change of [{paid_at:null},{payment_id:"inconnu"},{amount_cents:-1}]) {
    await assert.rejects(view.readCashInvoicePayments(async()=>({payments:[{...row,...change}]})));
  }
  assert.equal(src.match(/<CashInvoicePicker /g)?.length,1);
  assert.match(src,/basis === "platform_commission" && cashInvoice[\s\S]{0,80}<CashInvoicePicker/);
  assert.doesNotMatch(src.slice(src.indexOf("function PaymentPicker("),src.indexOf("function Ledger(")),/CashInvoice|artisan-dues/);
});
