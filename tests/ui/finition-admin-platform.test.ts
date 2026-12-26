// Finition 26/12/2026 — back-office plateforme : second facteur à l’entrée (securite.3), code demandé
// dans n’importe quel onglet, paiements en attente (paiement.4, paiement.8), dossiers nommés (p6.o4),
// décision de contestation sans choix par défaut (p6.6), journal lisible (p5.12). Vrais composants
// montés (StrictMode, Chromium), client simulé, 390 px.
import test from "node:test";
import assert from "node:assert/strict";
import { PRELUDE, skip, withScenarios } from "./phase2-lot-b-harness";

const ENTRY = `
import { createElement as h, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PlatformFinanceView } from "./components/features/platform-operations/platform-finance-view";
import { PlatformModerationView } from "./components/features/platform-operations/platform-moderation-view";
import { PlatformAuditView } from "./components/features/platform-operations/platform-audit-view";
import { PlatformMfaInvite } from "./components/features/platform-operations/platform-mfa-panel";
import { ApiRequestError } from "./components/app/api";
${PRELUDE}
const JOB = "d0000000-0000-4000-8000-000000000001", PAY = "30000000-0000-4000-8000-000000000001", CLIENT = "c0000000-0000-4000-8000-000000000001";
const caps = { support: true, support_reply: true, support_status: true, operators: true, audit: true, finance: true, reviews_moderation: true, refund_execution: false, invoice_rendering: true };
const none = Object.fromEntries(Object.keys(caps).map((k) => [k, false]));
const config = { commission: { setting_bps: 1200, setting_version: 1, checkout_bps: 1200, aligned: true }, payment_provider: { configured: true, mode: "test", live_enabled: false }, invoice_issuer: { configured: false } };
const access = (step) => ({ super_admin: !step, scopes: [], super_admin_count: 1, mfa: { enrolled: true, verified: !step, step_up_required: step }, capabilities: step ? none : caps, config });
const page = (n) => ({ limit: 25, total: n, has_more: false, next_cursor: null });
const scope = { userId: "f0000000-0000-4000-8000-000000000002", role: "admin", authority: { canWrite: true } };
const mfa = () => { throw new ApiRequestError(403, "Vérifiez", { code: "platform_mfa_required" }); };
const report = { payments: { paid_count: 0, paid_cents: 0, pending_count: 0, failed_count: 0, failed_attempts: 0 }, ledger: { settled_count: 0, settled_cents: 0, missing_settlement: 0, amount_mismatches: 0, commission_estimated_count: 0, commission_estimated_cents: 0, commission_withheld_count: 0, commission_withheld_cents: 0, refund_settled_count: 0, refund_settled_cents: 0 }, refund_requests: {}, disputes: {}, invoices: { invoice_count: 0, credit_note_count: 0 }, commission_setting: null, currency: "eur", generated_at: "2026-12-26T10:00:00Z" };
const names = { intervention_id: JOB, client_id: CLIENT, client_name: "Lina Volcy", artisan_id: "a0000000-0000-4000-8000-000000000001", artisan_name: "Volt Antilles" };
window.calls = [];
const context = { userId: () => scope.userId, generation: () => 1 };
const finance = (step, extra) => ({
  load: { me: async () => access(step), finance: async () => ({ report, config }), ledger: async () => ({ entries: [{ id: "1", request_id: "1", entry_kind: "payment_settled", direction: "credit", amount_cents: 12000, currency: "eur", payment_id: PAY, external_event_id: null, basis: {}, recorded_by: null, created_at: "2026-12-20T10:00:00Z", ...names }], page: page(1) }),
    settings: async () => ({ invoice_issuer: null, commission_bps: { key: "commission_bps", value: { bps: 1200 }, version: 1, updated_by: "", updated_at: "" } }),
    disputes: async () => ({ disputes: [], page: page(0) }),
    waitingCheckouts: async () => ({ checkouts: [{ id: "60000000-0000-4000-8000-000000000001", intervention_id: JOB, status: "open", amount_cents: 9000, currency: "eur", created_at: "2026-12-26T08:00:00Z", expires_at: null }] }),
    holdSettlements: async () => ({ capture_open: false, settlements: [{ intervention_id: JOB, completed_at: "2026-12-25T08:00:00Z", authorized_at: null, settlement_status: null }] }), ...extra?.load },
  command: { setSetting: async (body) => { window.calls.push(body); return mfa(); }, recheckCheckout: async (id) => { window.calls.push(id); return { outcome: "open", message: "Le client n’a pas encore payé." }; }, ...extra?.command },
});
const mount = (node) => { const div = mountPoint(); createRoot(div).render(h(StrictMode, null, node)); return div; };
const wide = () => document.documentElement.scrollWidth > document.documentElement.clientWidth;
window.scenarios = {
  async stepUp() {
    const out = {};
    for (const [name, View] of [["finance", PlatformFinanceView], ["moderation", PlatformModerationView], ["audit", PlatformAuditView]]) {
      const div = mount(h(View, { state: "available", unavailableMessage: "", scope, context, client: { load: { me: async () => access(true), reviews: async () => mfa(), audit: async () => mfa() }, command: {} } }));
      await until(() => div.querySelector("[data-platform-mfa]"));
      out[name] = txt(div);
    }
    return out;
  },
  async invite() { const div = mount(h(PlatformMfaInvite, { userId: scope.userId, onVerified() {} })); await until(() => btn(div, "Activer")); const before = txt(div); btn(div, "Activer").click(); await until(() => div.querySelector("[data-platform-mfa]")); return { before, after: txt(div) }; },
  async pending() {
    const opened = [];
    const div = mount(h(PlatformFinanceView, { state: "available", unavailableMessage: "", scope, context, client: finance(false), onNavigate: (v, p) => opened.push(v + ":" + p) }));
    await until(() => btn(div, "Paiements en attente")); btn(div, "Paiements en attente").click();
    await until(() => btn(div, "Relire chez Stripe")); btn(div, "Relire chez Stripe").click();
    await until(() => div.querySelector("[data-checkout-answer]"));
    div.querySelector("[data-checkout-open-dossier]").click();
    const text = txt(div), capture = !!div.querySelector("[data-hold-capture]");
    btn(div, "Écritures").click(); await until(() => div.querySelector("[data-ledger-open-dossier]"));
    return { text, capture, opened, ledger: txt(div), calls: window.calls, wide: wide() };
  },
  async paymentChoice() {
    const div = mount(h(PlatformFinanceView, { state: "available", unavailableMessage: "", scope, context, client: finance(false, { load: { invoices: async () => ({ invoices: [], page: page(0) }) }, command: { invoiceReadiness: async (body) => { window.calls.push(body); return { ready: true, missing: [], preview: { total_cents: 12000, tax_cents: 2000, subtotal_cents: 10000 } }; } } }) }));
    await until(() => btn(div, "Factures et avoirs")); btn(div, "Factures et avoirs").click();
    await until(() => div.querySelector("[data-payment-picker] option[value='" + PAY + "']"));
    const select = div.querySelector("[data-payment-picker]");
    select.value = PAY; select.dispatchEvent(new Event("change", { bubbles: true })); await tick(30);
    const issue = () => [...div.querySelectorAll("button")].find((button) => button.textContent.trim() === "Émettre" && !button.disabled);
    btn(div, "Vérifier les conditions").click(); await until(issue);
    issue().click(); await until(() => div.querySelector("[role=alertdialog]"));
    return { text: txt(div.querySelector("[role=alertdialog]")), calls: window.calls, wide: wide() };
  },
  async settings() {
    const div = mount(h(PlatformFinanceView, { state: "available", unavailableMessage: "", scope, context, client: finance(false) }));
    await until(() => btn(div, "Paramètres")); btn(div, "Paramètres").click();
    await until(() => div.querySelector("[data-commission-rate]"));
    const input = div.querySelector("[data-commission-rate]"), shown = input.value;
    setInput(input, "60"); btn(div, "Enregistrer").click(); await tick(30);
    const refused = txt(div);
    setInput(input, "15"); btn(div, "Enregistrer").click(); await until(() => btn(div, "Confirmer le taux")); btn(div, "Confirmer le taux").click();
    await until(() => div.querySelector("[data-platform-mfa]"));
    return { shown, refused, calls: window.calls, kept: div.querySelector("[data-commission-rate]").value, disabled: btn(div, "Confirmer le taux").disabled, wide: wide() };
  },
  async decide() {
    const review = { id: "70000000-0000-4000-8000-000000000001", author_id: CLIENT, rating: 2, body: "Avis", created_at: "2026-12-05T10:00:00Z", moderation: null, contestations: [{ id: "71000000-0000-4000-8000-000000000001", request_id: "1", review_id: "70000000-0000-4000-8000-000000000001", contested_by: "a", reason: "Faux", status: "open", version: 1, created_at: "2026-12-06T10:00:00Z", decided_by: null, decided_at: null, decision_note: "" }], ...names };
    const div = mount(h(PlatformModerationView, { state: "available", unavailableMessage: "", scope, client: { load: { me: async () => access(false), reviews: async () => ({ reviews: [review], page: page(1) }) }, command: { decideContestation: async (_id, body) => { window.calls.push(body); return mfa(); } } } }));
    await until(() => btn(div, "Trancher")); btn(div, "Trancher").click(); await tick(30);
    const form = div.querySelector("form"), select = form.querySelector("select"), initial = select.value;
    setInput(form.querySelector("textarea"), "Décision motivée du modérateur"); btn(form, "Confirmer").click(); await tick(30);
    const refused = txt(form), before = window.calls.length;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, "dismissed"); select.dispatchEvent(new Event("change", { bubbles: true })); await tick(30);
    btn(form, "Garder l’avis visible").click(); await until(() => div.querySelector("[data-platform-mfa]"));
    return { initial, refused, before, calls: window.calls, kept: form.querySelector("textarea").value, text: txt(div), wide: wide() };
  },
  async audit() {
    const entries = [{ id: 2, actor_id: null, action: "setting_updated", target_kind: "setting", target_id: "commission_bps", details: {}, created_at: "2026-12-20T10:00:00Z", source: "platform" }, { id: 1, actor_id: null, action: "admin_closed", target_kind: "intervention", target_id: JOB, details: {}, created_at: "2026-12-20T09:00:00Z", source: "dossier" }];
    const opened = [];
    const div = mount(h(PlatformAuditView, { state: "available", unavailableMessage: "", scope, client: { load: { me: async () => access(false), audit: async () => ({ entries, page: page(2) }) } }, onNavigate: (v, p) => opened.push(v + ":" + p) }));
    await until(() => div.querySelector("[data-audit-open-dossier]")); div.querySelector("[data-audit-open-dossier]").click();
    return { text: txt(div), opened, wide: wide() };
  },
};
`;

test("second facteur, paiements en attente, commission, contestation et journal", { skip }, async () => {
  await withScenarios(ENTRY, async (run, { errors, page }) => {
    const choice = await run("paymentChoice");
    assert.match(choice.text, /INT-D00000/);
    assert.doesNotMatch(choice.text, /30000000-0000/);
    assert.equal(choice.calls[0].payment_id, "30000000-0000-4000-8000-000000000001");
    assert.equal(choice.wide, false);
    const step = await run("stepUp");
    for (const view of ["finance", "moderation", "audit"]) {
      assert.match(step[view], /restent fermés/, view);
      assert.doesNotMatch(step[view], /nécessite l’habilitation|Forbidden/, view);
    }
    const invite = await run("invite");
    assert.match(invite.before, /Factures, avoirs/);
    assert.match(invite.after, /Commencer la vérification/);
    const pending = await run("pending");
    assert.match(pending.text, /Dossier INT-D00000/);
    assert.match(pending.text, /Le client n’a pas encore payé/);
    assert.match(pending.text, /seul le client peut valider/);
    assert.equal(pending.capture, false, "aucun encaissement proposé quand le serveur le ferme");
    assert.deepEqual(pending.opened, ["intervention:d0000000-0000-4000-8000-000000000001"]);
    assert.match(pending.ledger, /Client : Lina Volcy · Artisan : Volt Antilles/);
    assert.equal(pending.wide, false);
    const settings = await run("settings");
    assert.equal(settings.shown, "12");
    assert.match(settings.refused, /ne peut pas dépasser 50 %/);
    assert.deepEqual(settings.calls.at(-1), { key: "commission_bps", value: { bps: 1500 }, expected_version: 1 });
    assert.equal(settings.kept, "15");
    assert.equal(settings.disabled, true, "rien n’est renvoyé avant le code");
    assert.equal(settings.wide, false);
    const decide = await run("decide");
    assert.equal(decide.initial, "");
    assert.match(decide.refused, /Choisissez une décision/);
    assert.equal(decide.before, settings.calls.length, "aucun envoi sans choix");
    assert.equal(decide.calls.at(-1).decision, "dismissed");
    assert.equal(decide.kept, "Décision motivée du modérateur");
    assert.match(decide.text, /Lina Volcy/);
    assert.equal(decide.wide, false);
    const audit = await run("audit");
    assert.match(audit.text, /Réglage : taux de commission/);
    assert.match(audit.text, /Dossier INT-D00000/);
    assert.doesNotMatch(audit.text, /admin_closed|setting_updated|COMMISSI/);
    assert.equal(audit.wide, false);
    if (process.env.QA_SHOT) await page.screenshot({ path: `${process.env.QA_SHOT}/platform.png`, fullPage: true });
    assert.deepEqual(errors, []);
  });
});
