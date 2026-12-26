"use client";
// Prepared finance (contract A1/A2): ledger, reconciliation, invoices/credit notes, refund requests, disputes, settings.
// Approving a request and executing its refund are separate actions.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { BillingSubject, ContractState, Dispute, DisputeOutcome, FinanceConfig, FinanceReport, Invoice, InvoiceReadiness, LedgerEntry, Page, PlatformAccess, PlatformClient, PlatformViewScope, RefundRequest } from "../../../lib/features/platform-operations/types";
import { orderReference } from "../../../shared/order-reference";
import { COMMISSION_CEILING_BPS, COMMISSION_CEILING_MESSAGE } from "../../../shared/commission-ceiling";
import { COMMISSION_NOT_CONFIGURED, outstandingEstimate, refundExecutionMessage } from "../../../lib/features/platform-operations/config";
import { api, ApiRequestError } from "../../app/api";
import { z } from "zod";
import { PLATFORM_MFA_MESSAGE, platformMfaRequired } from "../../../shared/platform-mfa";
import { PlatformMfaPanel, PlatformMfaStepUp } from "./platform-mfa-panel";
import { ArtisanDues } from "../../role/artisan-dues";
import { PendingPayments } from "./pending-payments";
import { RefundExecutionPanel } from "../refund-execution/refund-execution-panel";
import { ReconciliationPanel } from "../finance-reconciliation/reconciliation-panel";
import { SubscriptionsCatalogPanel } from "../subscriptions-catalog/catalog-panel";
import { FinanceProofsTab } from "../finance-proofs/proofs-panel";
import type { Context as ReconciliationContext } from "../finance-reconciliation/model";
import { EMPTY_READINESS, UUID_RE, disputeActions, readinessFingerprint, readinessReduce, refundActions, refundStatusLabel, validateAmountCents, validateDisputeDecision, validateRefundDecision, validateText, type ReadinessTarget } from "../../../lib/features/platform-operations/state-machines";
import type { PlatformDemo } from "../../../lib/features/platform-operations/demo";
import { invoiceDocumentLinks } from "../../../lib/features/platform-operations/invoice-links";
import { EmptyState, ErrorBox, Field, Gate, Loading, Pager, Panel, ReadOnly, dateTime, errorText, money, newRequestId, scopeKey, shortId, useLoad } from "./shared";
import styles from "./platform-operations.module.css";
import { TAX_RATE_OPTIONS, isTaxRate, parseTaxRateInput, taxRateLabel, type TaxRate } from "../../app/tax-rate";

export type PlatformFinanceViewProps = { state: ContractState; unavailableMessage: string; scope: PlatformViewScope; client: PlatformClient; context: ReconciliationContext; demo?: PlatformDemo; onNavigate?: (view: string, param?: string) => void };
type Tab = "overview" | "dues" | "pending" | "ledger" | "invoices" | "refunds" | "disputes" | "observations" | "proofs" | "subscriptions" | "settings";
const TABS: { id: Tab; label: string }[] = [{ id: "overview", label: "Vérification des comptes" }, { id: "pending", label: "Paiements en attente" }, { id: "ledger", label: "Écritures" }, { id: "dues", label: "Commissions et frais artisans" }, { id: "invoices", label: "Factures et avoirs" }, { id: "refunds", label: "Remboursements" }, { id: "disputes", label: "Litiges" }, { id: "observations", label: "Observations du prestataire" }, { id: "proofs", label: "Preuves" }, { id: "subscriptions", label: "Abonnements" }, { id: "settings", label: "Paramètres" }];
const DEMO_NOTE = "Mode démonstration : aucune action n’est envoyée.";
const KIND_LABEL: Record<LedgerEntry["entry_kind"], string> = { payment_settled: "Règlement enregistré", commission_estimated: "Commission estimée (non prélevée)", commission_withheld: "Commission prélevée (confirmée)", refund_settled: "Remboursement confirmé" };
const MISSING_LABEL: Record<string, string> = { billing_contact: "coordonnées de facturation manquantes", payment_not_settled: "paiement non confirmé", quote_not_accepted: "devis non accepté", already_issued: "facture déjà émise pour ce paiement", artisan_company_name: "raison sociale de l’artisan manquante", artisan_siret: "SIRET de l’artisan manquant", artisan_legal_status: "forme juridique de l’artisan manquante", artisan_address: "adresse de l’artisan manquante", artisan_identity: "identité légale de l’artisan incomplète", platform_issuer: "émetteur plateforme non configuré", platform_commission_vat_rate: "taux de TVA de commission non configuré", commission_not_confirmed: "commission non confirmée par le prestataire de paiement", payment_total_mismatch: "montant du règlement incohérent avec le devis", amendment_snapshot_mismatch: "versions des avenants à vérifier", invoice_mixed_tax_rates: "plusieurs taux de TVA : une facture adaptée est nécessaire", invoice_lines_limit: "trop de lignes pour ce document", invoice_tax_rounding_mismatch: "arrondi de TVA à vérifier", amendment_invalid: "avenant non exploitable" };
/** Unknown readiness code: still a BLOCKING condition, never shown raw. */
const MISSING_FALLBACK = "condition bloquante non détaillée : vérifiez le dossier avant toute émission";

// ---- F2: preview amounts are shown only when the server gave them as safe integers ----------------
export const PREVIEW_UNAVAILABLE = "Montants de l’aperçu indisponibles : vérifiez à nouveau.";
export type PreviewAmounts = { total_cents: number; tax_cents: number; subtotal_cents: number };
const safeCents = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
/** null ⇒ blocking: never a substituted 0, never an « Émettre » button. */
export function previewAmounts(preview: InvoiceReadiness["preview"] | null | undefined): PreviewAmounts | null {
  if (!preview) return null;
  const { total_cents, tax_cents, subtotal_cents } = preview;
  if (!(safeCents(total_cents) && safeCents(tax_cents) && safeCents(subtotal_cents) && total_cents > 0)) return null;
  // HT + TVA must equal TTC exactly (and the sum stay a safe integer): an inconsistent preview blocks.
  const sum = subtotal_cents + tax_cents;
  return Number.isSafeInteger(sum) && sum === total_cents ? { total_cents, tax_cents, subtotal_cents } : null;
}

// ---- F3: explicit confirmation with a FROZEN payload ---------------------------------------------
/** A confirmation holds a cloned, recursively frozen copy of the payload taken when it opened; any input change
 *  cancels it (re-confirmation required). The request_id inside is the form's current one, so a
 *  retry after a failure reuses it (a new one is generated only after success, as before). */
export type Confirmation<P> = { payload: Readonly<P>; summary: string[] } | null;
export function openConfirmation<P extends object>(payload: P, summary: string[]): Confirmation<P> {
  return { payload: deepFreeze(structuredCloneSafe(payload)), summary: [...summary] };
}
function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}
function structuredCloneSafe<P>(value: P): P {
  return JSON.parse(JSON.stringify(value)) as P;
}
export function ConfirmBox({ title, summary, confirmLabel, busy, onConfirm, onCancel }: { title: string; summary: string[]; confirmLabel: string; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className={styles.card} role="alertdialog" aria-label={title} data-finance-confirm="">
      <strong>{title}</strong>
      <ul className={styles.list}>{summary.map((line) => <li key={line}>{line}</li>)}</ul>
      <div className={styles.actions}>
        <button type="button" className={`${styles.button} ${styles.primary}`} disabled={busy} onClick={onConfirm} data-finance-confirm-ok="">{confirmLabel}</button>
        <button type="button" className={styles.button} disabled={busy} onClick={onCancel}>Annuler</button>
      </div>
    </div>
  );
}

// ---- F4: ledger basis — allowlisted business keys only, provider ids never shown ----------------
const SOURCE_LABEL: Record<string, string> = { payments: "règlement enregistré", provider_event: "confirmé par le prestataire de paiement" };
const RATE_SOURCE_LABEL: Record<string, string> = { platform_setting: "paramètre enregistré à l’époque", checkout_snapshot: "taux enregistré lors du paiement en ligne", hold_snapshot: "taux enregistré lors de l’empreinte bancaire" };
const BASIS_LABELS: Record<string, { label: string; format: (v: unknown) => string | null }> = {
  // Own-property lookups only: inherited names (« __proto__ », « constructor »…) are never labels.
  source: { label: "Origine", format: (v) => (typeof v === "string" && Object.prototype.hasOwnProperty.call(SOURCE_LABEL, v) && SOURCE_LABEL[v]) || null },
  paid_at: { label: "Réglé le", format: (v) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? dateTime(v) : null) },
  quote_id: { label: "Devis", format: (v) => (typeof v === "string" && UUID_RE.test(v) ? shortId(v) : null) },
  rate_source: { label: "Origine du taux", format: (v) => (typeof v === "string" && Object.prototype.hasOwnProperty.call(RATE_SOURCE_LABEL, v) && RATE_SOURCE_LABEL[v]) || null },
  bps: { label: "Taux", format: (v) => (typeof v === "number" && Number.isSafeInteger(v) ? `${(v / 100).toFixed(2)} %` : null) },
  setting_version: { label: "Version du paramètre", format: (v) => (typeof v === "number" && Number.isSafeInteger(v) ? String(v) : null) },
  gross_cents: { label: "Montant de base", format: (v) => (safeCents(v) ? money(v) : null) },
  amount_cents: { label: "Montant", format: (v) => (safeCents(v) ? money(v) : null) },
  tax_included: { label: "TVA incluse", format: (v) => (typeof v === "boolean" ? (v ? "oui" : "non") : null) },
  version: { label: "Version", format: (v) => (typeof v === "number" && Number.isSafeInteger(v) ? String(v) : null) },
  refund_request_id: { label: "Demande de remboursement", format: (v) => (typeof v === "string" && UUID_RE.test(v) ? shortId(v) : null) },
};
/** Known keys with French labels; every other key (provider references, event/session ids…) is
 *  only counted, never rendered. */
export function ledgerBasisRows(basis: Record<string, unknown> | null | undefined): { rows: { label: string; value: string }[]; hidden: number } {
  const rows: { label: string; value: string }[] = [];
  let hidden = 0;
  for (const [key, value] of Object.entries(basis ?? {})) {
    const known = Object.prototype.hasOwnProperty.call(BASIS_LABELS, key) ? BASIS_LABELS[key] : null;
    const shown = known ? known.format(value) : null;
    if (known && shown !== null) rows.push({ label: known.label, value: shown });
    else hidden++;
  }
  return { rows, hidden };
}
export function LedgerBasis({ basis }: { basis: Record<string, unknown> | null | undefined }) {
  const { rows, hidden } = ledgerBasisRows(basis);
  return (
    <>
      {rows.map((r) => <span key={r.label}>{r.label} : {r.value}</span>)}
      {hidden > 0 && <span className={styles.hint}>{hidden === 1 ? "1 autre détail non affiché" : `${hidden} autres détails non affichés`}</span>}
    </>
  );
}

type RefundDraft = { paymentId: string; paymentLabel?: string; amount: string; reason: string; requestId: string };
export type Ctx = { client: PlatformClient; demo?: PlatformDemo; canWrite: boolean; superAdmin: boolean; notify: (m: { kind: "ok" | "error"; text: string } | null) => void; busy: boolean; act: (work: () => Promise<unknown | null>, done: string, after?: () => void) => Promise<void>; scopeKey: string; rendering: boolean; refundExecution: boolean; /** Server-reported provider state (never a secret): the honest reason when execution is off. */ paymentProvider: PlatformAccess["config"]["payment_provider"] | null; userId: string; /** Refund request being typed: kept above the tab so an MFA step-up (or a rights refresh) never empties it. */ refundDraft: RefundDraft; setRefundDraft: (d: RefundDraft) => void; /** True while the writes wait for the second-factor code. */ mfaPending: boolean; /** Commission really taken by the card checkout (server setting), when known. */ checkoutBps: number | null; /** Opens the exact target (dossier by id) through the anchor. */ onNavigate?: (view: string, param?: string) => void };

export function PlatformFinanceView(props: PlatformFinanceViewProps) {
  return <Gate state={props.state} unavailableMessage={props.unavailableMessage} title="Finance plateforme"><Inner key={scopeKey(props.scope)} {...props} /></Gate>;
}
function Inner({ scope, client, context, demo, onNavigate }: PlatformFinanceViewProps) {
  const [tab, setTab] = useState<Tab>("overview");
  const me = useLoad<PlatformAccess>(() => (demo ? Promise.resolve(demo.access) : client.load.me()), [demo]);
  const [message, notify] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [refundDraft, setRefundDraft] = useState<RefundDraft>(() => ({ paymentId: "", amount: "", reason: "", requestId: newRequestId() }));
  const act = useCallback(async (work: () => Promise<unknown | null>, done: string, after?: () => void) => {
    if (busy || mfaRequired) return;
    if (demo) { notify({ kind: "error", text: DEMO_NOTE }); return; }
    setBusy(true); notify(null);
    try { const result = await work(); if (result !== null) { notify({ kind: "ok", text: done }); after?.(); } }
    catch (e) {
      if (e instanceof ApiRequestError && platformMfaRequired(e.status, e)) setMfaRequired(true);
      else notify({ kind: "error", text: errorText(e) });
    } finally { setBusy(false); }
  }, [busy, demo, mfaRequired]);
  if (me.loading && !me.data) return <Loading label="Chargement des droits…" />;
  if (me.error && !me.data) return <ErrorBox message={me.error} onRetry={me.reload} />;
  if (me.data?.mfa?.step_up_required) return <PlatformMfaStepUp userId={scope.userId} onVerified={me.reload} />;
  if (!me.data?.capabilities.finance) return <div className="forbidden"><strong>Cet espace nécessite l’habilitation Finance.</strong><p>Demandez-la à un super-administrateur.</p></div>;
  const canWrite = scope.authority.canWrite && !demo && (me.data.super_admin || me.data.scopes.includes("finance_write"));
  const ctx: Ctx = { client, demo, canWrite, superAdmin: !demo && scope.authority.canWrite && me.data.super_admin, notify, busy: busy || mfaRequired, act, scopeKey: scopeKey(scope), rendering: me.data.capabilities.invoice_rendering === true, refundExecution: canWrite && me.data.capabilities.refund_execution === true, userId: scope.userId, refundDraft, setRefundDraft, mfaPending: mfaRequired, checkoutBps: me.data.config?.commission?.checkout_bps ?? null, paymentProvider: me.data.config?.payment_provider ?? null, onNavigate };
  return (
    <div className={styles.view} data-module="platform-operations" data-platform-view="finance">
      <div className={styles.head}><div><h2>Finance plateforme</h2><p>Consultez les paiements confirmés et les documents associés. {ctx.refundExecution ? "Les demandes approuvées et éligibles peuvent être remboursées via Stripe." : "L’exécution des remboursements est indisponible dans cet espace."}</p></div></div>
      {!scope.authority.canWrite && <ReadOnly reason={scope.authority.reason} />}
      {scope.authority.canWrite && !ctx.canWrite && !demo && <ReadOnly reason="votre habilitation Finance ne permet pas de modifier." />}
      {demo && <p className={styles.alert}>{DEMO_NOTE}</p>}
      <ConfigNotices config={me.data.config} />
      <div className={styles.tabs} role="tablist" aria-label="Sections finance">{TABS.filter((t) => (t.id !== "dues" || demo || me.data?.super_admin || me.data?.scopes.includes("finance_read")) && (t.id !== "settings" || me.data?.super_admin) && (t.id !== "observations" || demo || me.data?.super_admin || me.data?.scopes.includes("finance_read")) && (t.id !== "subscriptions" || demo || me.data?.super_admin || me.data?.scopes.includes("finance_read")) && (t.id !== "proofs" || demo || me.data?.super_admin || me.data?.scopes.includes("finance_read"))).map((t) => <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={styles.tab} onClick={() => { setTab(t.id); notify(null); }}>{t.label}</button>)}</div>
      {message && <p className={message.kind === "ok" ? styles.success : styles.error} role={message.kind === "ok" ? "status" : "alert"}>{message.text}</p>}
      {/* securite.3 — any tab may be asked for the code: the panel stays above the current tab and
          the typed values below are kept. */}
      {canWrite && mfaRequired && <PlatformMfaPanel userId={scope.userId} onVerified={() => {
        setMfaRequired(false);
        me.reload();
        notify({ kind: "ok", text: "Identité vérifiée. Vous pouvez confirmer à nouveau l’action." });
      }} />}
      {tab === "overview" && <Overview ctx={ctx} />}
      {tab === "pending" && <PendingPayments ctx={ctx} />}
      {tab === "dues" && (demo || me.data.super_admin || me.data.scopes.includes("finance_read")) && <ArtisanDues role="admin" demo={Boolean(demo)} context={context} canWrite={canWrite && !ctx.busy} onMfa={()=>setMfaRequired(true)} onOpen={onNavigate ? id=>onNavigate("intervention",id) : undefined} />}
      {tab === "ledger" && <Ledger ctx={ctx} />}
      {tab === "invoices" && <Invoices ctx={ctx} />}
      {tab === "refunds" && <Refunds ctx={ctx} />}
      {tab === "disputes" && <Disputes ctx={ctx} />}
      {tab === "observations" && <ReconciliationPanel demo={Boolean(demo)} canRead={me.data.super_admin || me.data.scopes.includes("finance_read")} canWrite={scope.authority.canWrite && !demo && (me.data.super_admin || (me.data.scopes.includes("finance_read") && me.data.scopes.includes("finance_write")))} context={context} onOpenDossier={onNavigate ? (id) => onNavigate("intervention", id) : undefined} />}
      {tab === "proofs" && <FinanceProofsTab paymentPicker={(value, onPick, error) => <PaymentPicker ctx={ctx} value={value} onPick={onPick} error={error} />} demo={Boolean(demo)} canRead={me.data.super_admin || me.data.scopes.includes("finance_read")} canWrite={scope.authority.canWrite && !demo && (me.data.super_admin || (me.data.scopes.includes("finance_read") && me.data.scopes.includes("finance_write")))} context={context} />}
      {tab === "subscriptions" && <SubscriptionsCatalogPanel demo={Boolean(demo)} canRead={me.data.super_admin || me.data.scopes.includes("finance_read")} sessionWritable={scope.authority.canWrite && !demo} context={context} />}
      {tab === "settings" && me.data.super_admin && <Settings ctx={ctx} onSaved={me.reload} />}
    </div>
  );
}
function ConfigNotices({ config }: { config: FinanceConfig }) {
  return (
    <div className={styles.strip}>
      <Stat label="Prestataire de paiement" value={config.payment_provider.configured ? (config.payment_provider.mode === "live" ? (config.payment_provider.live_enabled ? "Réel activé" : "Réel non activé") : "Mode test") : "Non configuré"} note="Remboursements et commissions réelles indisponibles sans confirmation du prestataire de paiement." />
      <Stat label="Taux de commission (paramètre)" value={config.commission.setting_bps === null ? "Non configuré" : `${(config.commission.setting_bps / 100).toFixed(2)} %`} note={config.commission.aligned === false ? "Écart avec le taux du paiement en ligne : à vérifier." : config.commission.aligned === null ? COMMISSION_NOT_CONFIGURED : "Aligné avec le paiement en ligne."} />
      <Stat label="Émetteur plateforme" value={config.invoice_issuer.configured ? "Configuré" : "Non configuré"} note="Requis pour toute facture de commission." />
    </div>
  );
}
function Stat({ label, value, note }: { label: string; value: ReactNode; note?: string }) { return <dl className={styles.stat}><dt>{label}</dt><dd>{value}{note && <><br /><small>{note}</small></>}</dd></dl>; }
function Message({ children }: { children: ReactNode }) { return <p className={styles.hint}>{children}</p>; }
function useList<T>(ctx: Ctx, load: (cursor: string | null) => Promise<T | null>, demoValue: T, deps: unknown[]) {
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const cursor = cursors[cursors.length - 1] ?? null;
  const list = useLoad<T>(() => (ctx.demo ? Promise.resolve(demoValue) : load(cursor)), [ctx.demo, cursor, ...deps]);
  return { ...list, cursors, cursor, pager: (page: Page) => <Pager page={page} canPrev={cursors.length > 1} onPrev={() => setCursors((c) => c.slice(0, -1))} onNext={() => page.next_cursor && setCursors((c) => [...c, page.next_cursor])} />, resetCursor: () => setCursors([null]) };
}
const demoPage = (total: number): Page => ({ limit: 25, total, has_more: false, next_cursor: null });

// ---- Overview ----------------------------------------------------------------------------
function Overview({ ctx }: { ctx: Ctx }) {
  const data = useLoad<{ report: FinanceReport; config: FinanceConfig }>(() => (ctx.demo ? Promise.resolve({ report: ctx.demo.report, config: ctx.demo.access.config }) : ctx.client.load.finance()), [ctx.demo]);
  if (data.loading && !data.data) return <Loading label="Calcul du rapport…" />;
  if (data.error && !data.data) return <ErrorBox message={data.error} onRetry={data.reload} />;
  if (!data.data) return null;
  const r = data.data.report;
  const estimate = outstandingEstimate(r);
  return (
    <>
      <Panel title="Paiements et écritures" intro={`Comptes exacts au ${dateTime(r.generated_at)}. Les montants sont TTC, en euros.`}
        action={ctx.canWrite && <button type="button" className={`${styles.button} ${styles.primary}`} disabled={ctx.busy} onClick={() => ctx.act(() => ctx.client.command.reconcile({ limit: 200 }), "Vérification terminée. Les commissions sont calculées au taux enregistré pour chaque règlement. Les espèces sont suivies dans Commissions et frais artisans.", data.reload)}>Inscrire les règlements manquants</button>}>
        <div className={styles.strip}>
          <Stat label="Paiements réglés" value={`${r.payments.paid_count} · ${money(r.payments.paid_cents)}`} note={`Règlements par carte uniquement. En attente : ${r.payments.pending_count} · échoués : ${r.payments.failed_count} · tentatives échouées : ${r.payments.failed_attempts}`} />
          <Stat label="Règlements au registre" value={`${r.ledger.settled_count} · ${money(r.ledger.settled_cents)}`} note={r.ledger.missing_settlement ? `${r.ledger.missing_settlement > 1 ? `${r.ledger.missing_settlement} règlements confirmés pas encore inscrits` : "1 règlement confirmé pas encore inscrit"} au registre. Cette vérification traite jusqu’à 200 règlements à la fois. S’il en reste, consultez le journal d’audit pour vérifier les éventuels conflits avant de relancer.` : "Tous les règlements par carte sont inscrits. Les anciennes déclarations sur place ne prouvent pas un encaissement bancaire."} />
          <Stat label="Écarts de montant" value={String(r.ledger.amount_mismatches)} note="Écritures dont le montant ou la devise diffère du paiement." />
          <Stat label="Commission estimée (non prélevée)" value={`${estimate.count} · ${money(estimate.cents)}`} note={`Taux enregistré pour chaque transaction.${estimate.superseded ? ` Hors ${estimate.superseded.count} ${estimate.superseded.count > 1 ? "estimations" : "estimation"} du registre (${money(estimate.superseded.cents)}) portant sur des règlements dont la commission est déjà prélevée et confirmée.` : ""}`} />
          <Stat label="Commission prélevée (confirmée)" value={`${r.ledger.commission_withheld_count} · ${money(r.ledger.commission_withheld_cents)}`} note={`Connue seulement après confirmation du prestataire de paiement.${r.ledger.refund_settled_count > 0 ? " Montant prélevé à l’origine : la part de commission éventuellement restituée par le prestataire lors d’un remboursement n’en est pas déduite ici ; elle figure dans les observations du prestataire « à examiner »." : ""}`} />
          <Stat label="Remboursements confirmés" value={`${r.ledger.refund_settled_count} · ${money(r.ledger.refund_settled_cents)}`} note={r.ledger.refund_settled_count > 0 ? "Confirmés par le prestataire de paiement. Le transfert à l’artisan et la commission sont ajustés par le prestataire selon la politique de remboursement en vigueur." : undefined} />
        </div>
      </Panel>
      <Panel title="Demandes, litiges et documents">
        <div className={styles.strip}>
          {Object.entries(r.refund_requests).map(([status, v]) => <Stat key={status} label={refundStatusLabel(status as RefundRequest["status"])} value={`${v.count} · ${money(v.cents)}`} />)}
          {!Object.keys(r.refund_requests).length && <Stat label="Demandes de remboursement" value="0" />}
          {Object.entries(r.disputes).map(([status, c]) => <Stat key={status} label={`Litiges ${DISPUTE_LABEL[status as Dispute["status"]] ?? status}`} value={String(c)} />)}
          <Stat label="Factures / avoirs" value={`${r.invoices.invoice_count} / ${r.invoices.credit_note_count}`} />
        </div>
      </Panel>
    </>
  );
}
const DISPUTE_LABEL: Record<Dispute["status"], string> = { open: "ouverts", under_review: "en examen", resolved: "résolus", closed: "clos" };

/** Show the dossier, payer, amount and date. Only the API receives the payment UUID. */
function PaymentPicker({ ctx, value, disabled, onPick, error, selectedLabel }: {
  ctx: Ctx; value: string; disabled?: boolean; onPick: (id: string, label: string) => void; error?: string; selectedLabel?: string;
}) {
  const [picked, setPicked] = useState({ id: "", label: "" });
  const demo = { entries: (ctx.demo?.ledger ?? []).filter((e) => e.entry_kind === "payment_settled"), page: demoPage(0) };
  const list = useList(ctx, (cursor) => ctx.client.load.ledger({ entry_kind: "payment_settled", cursor, limit: 25 }), demo, []);
  const entries = list.data?.entries ?? [];
  const label = (e: LedgerEntry) => [e.intervention_id ? orderReference(e.intervention_id) : "Dossier non renseigné", e.client_name, money(e.amount_cents, e.currency), dateTime(e.created_at)].filter(Boolean).join(" · ");
  const currentLabel = picked.id === value ? picked.label : selectedLabel;
  return (
    <div className={styles.form} style={{ minWidth: 0 }}>
      <Field full label="Choisir le dossier réglé" error={error} hint={list.data && !entries.length ? "Aucun règlement sur cette page. Vérifiez le registre des paiements." : undefined}>
        <select style={{ width: "100%", minWidth: 0 }} value={value} disabled={disabled || ctx.busy || list.loading || !entries.length} onChange={(e) => {
          const entry = entries.find((row) => row.payment_id === e.target.value);
          const id = entry?.payment_id ?? "", text = entry ? label(entry) : "";
          setPicked({ id, label: text });
          onPick(id, text);
        }} data-payment-picker="">
          <option value="">{list.loading ? "Lecture des paiements…" : "Sélectionner…"}</option>
          {value && !entries.some((e) => e.payment_id === value) && <option value={value}>{currentLabel || "Règlement sélectionné"}</option>}
          {entries.map((e) => <option key={e.id} value={e.payment_id}>{label(e)}</option>)}
        </select>
      </Field>
      {list.error && <ErrorBox message={list.error} onRetry={list.reload} />}
      {!list.loading && list.data && (list.cursor || list.data.page.has_more) && <div className={styles.full}>{list.pager(list.data.page)}</div>}
    </div>
  );
}

// ---- Ledger ------------------------------------------------------------------------------
function Ledger({ ctx }: { ctx: Ctx }) {
  const [kind, setKind] = useState("");
  const list = useList(ctx, (cursor) => ctx.client.load.ledger({ entry_kind: kind || null, cursor, limit: 25 }), { entries: ctx.demo?.ledger ?? [], page: demoPage(ctx.demo?.ledger.length ?? 0) }, [kind]);
  return (
    <Panel title="Écritures" intro="Une écriture ne se modifie pas ; elle garde le calcul qui l’a produite." action={<div className={styles.toolbar}><label>Nature<select value={kind} onChange={(e) => { setKind(e.target.value); list.resetCursor(); }}><option value="">Toutes</option>{Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label></div>}>
      {list.loading && !list.data ? <Loading /> : list.error && !list.data ? <ErrorBox message={list.error} onRetry={list.reload} /> : !list.data?.entries.length ? <EmptyState title="Aucune écriture">« Inscrire les règlements manquants » ajoute les paiements confirmés ; les commissions prélevées et remboursements n’apparaissent qu’après confirmation du prestataire.</EmptyState> : (
        <div className={styles.tableWrap}><table className={styles.table}><caption className={styles.srOnly}>Écritures du registre</caption>
          <thead><tr><th>Date</th><th>Nature</th><th>Dossier</th><th className={styles.num}>Montant</th><th>Base</th></tr></thead>
          <tbody>{list.data.entries.map((e) => <tr key={e.id}><td>{dateTime(e.created_at)}</td><td>{KIND_LABEL[e.entry_kind]}</td><td><PaymentOf ctx={ctx} row={e} attr="data-ledger-open-dossier" /></td><td className={styles.num}>{e.direction === "debit" ? "−" : "+"}{money(e.amount_cents, e.currency)}</td><td className={styles.details}><LedgerBasis basis={e.basis} /></td></tr>)}</tbody></table></div>
      )}
      {list.data && list.pager(list.data.page)}
    </Panel>
  );
}

// ---- Invoices ------------------------------------------------------------------------------
function DocumentLinks({ ctx, invoiceId }: { ctx: Ctx; invoiceId: string }) {
  const links = invoiceDocumentLinks({ invoiceId, rendering: ctx.rendering, demo: Boolean(ctx.demo) });
  if (links.state === "unavailable") return <span className={styles.hint}>{links.note}</span>;
  if (links.state === "demo") return <span className={styles.actions}><span role="link" aria-disabled="true" className={styles.disabledLink}>Ouvrir le PDF</span><span role="link" aria-disabled="true" className={styles.disabledLink}>Télécharger</span><span className={styles.hint}>{links.note}</span></span>;
  return <span className={styles.actions}><a className={styles.link} href={links.open} target="_blank" rel="noopener">Ouvrir le PDF</a><a className={styles.link} href={links.download}>Télécharger</a></span>;
}
/** Which dossier, client and artisan a payment belongs to; the payment's own code when unknown. */
function PaymentOf({ ctx, row, attr }: { ctx: Ctx; row: { payment_id: string; intervention_id?: string; client_name?: string | null; artisan_name?: string | null }; attr: string }) {
  if (!row.intervention_id) return <span className={styles.mono} title={row.payment_id}>Paiement {shortId(row.payment_id)}</span>;
  const people = [row.client_name && `Client : ${row.client_name}`, row.artisan_name && `Artisan : ${row.artisan_name}`].filter(Boolean).join(" · ");
  return <span className={styles.details}><DossierLink ctx={ctx} id={row.intervention_id} attr={attr} />{people && <span>{people}</span>}</span>;
}
/** Exact dossier of a finance row; without a navigator (or a valid id) the reference stays text. */
export function DossierLink({ ctx, id, attr }: { ctx: Ctx; id: string; attr: string }) {
  if (!ctx.onNavigate || !UUID_RE.test(id)) return <span>Dossier {orderReference(id)}</span>;
  return (
    <button type="button" className="text-button" onClick={() => ctx.onNavigate!("intervention", id)} {...{ [attr]: id }}>
      Dossier {orderReference(id)}
    </button>
  );
}
function InvoiceDetail({ ctx, id, onClose }: { ctx: Ctx; id: string; onClose: () => void }) {
  const detail = useLoad(() => (ctx.demo ? Promise.resolve({ invoice: ctx.demo.invoices.find((i) => i.id === id) as Invoice, credit_notes: [] as Invoice[], document: null }) : ctx.client.load.invoice(id)), [ctx.demo, id]);
  return (
    <Panel title="Détail du document" action={<button type="button" className={styles.button} onClick={onClose}>Fermer</button>}>
      {detail.loading && !detail.data ? <Loading /> : detail.error && !detail.data ? <ErrorBox message={detail.error} onRetry={detail.reload} /> : !detail.data?.invoice ? <EmptyState title="Document introuvable" /> : (
        <>
          <dl className={styles.kv}>
            <dt>Numéro</dt><dd className={styles.mono}>{detail.data.invoice.number}</dd>
            <dt>Type</dt><dd>{detail.data.invoice.kind === "invoice" ? "Facture" : "Avoir"} · {detail.data.invoice.basis === "service" ? "prestation" : "commission"} · émis le {dateTime(detail.data.invoice.issued_at)}</dd>
            <dt>Émetteur</dt><dd>{detail.data.invoice.issuer.legal_name}{detail.data.invoice.issuer.siret && ` · SIRET ${detail.data.invoice.issuer.siret}`}<br />{detail.data.invoice.issuer.address}</dd>
            <dt>Destinataire</dt><dd>{detail.data.invoice.recipient.name ?? detail.data.invoice.recipient.legal_name}<br />{detail.data.invoice.recipient.address}</dd>
            <dt>Dossier</dt><dd><DossierLink ctx={ctx} id={detail.data.invoice.intervention_id} attr="data-invoice-detail-open-dossier" /></dd>
            <dt>Montants</dt><dd>HT {money(detail.data.invoice.subtotal_cents)} · TVA {money(detail.data.invoice.tax_cents)} ({Number(detail.data.invoice.tax_rate)} %) · TTC {money(detail.data.invoice.total_cents)}</dd>
            {detail.data.invoice.reason && <><dt>Motif</dt><dd>{detail.data.invoice.reason}</dd></>}
            <dt>Document</dt><dd><DocumentLinks ctx={ctx} invoiceId={detail.data.invoice.id} /></dd>
          </dl>
          <div className={styles.tableWrap}><table className={styles.table}><caption className={styles.srOnly}>Lignes du document</caption><thead><tr><th>Libellé</th><th className={styles.num}>Qté</th><th className={styles.num}>PU HT</th></tr></thead><tbody>{detail.data.invoice.lines.map((l, i) => <tr key={i}><td>{l.label}</td><td className={styles.num}>{l.quantity}</td><td className={styles.num}>{money(l.unit_price_cents)}</td></tr>)}</tbody></table></div>
          {detail.data.credit_notes.length > 0 && <ul className={styles.list}>{detail.data.credit_notes.map((n) => <li key={n.id} className={styles.card}><div className={styles.panelHead}><span>Avoir <span className={styles.mono}>{n.number}</span> · {money(n.total_cents)} · {dateTime(n.issued_at)}</span><DocumentLinks ctx={ctx} invoiceId={n.id} /></div>{n.reason && <span className={styles.hint}>{n.reason}</span>}</li>)}</ul>}
        </>
      )}
    </Panel>
  );
}
function Invoices({ ctx }: { ctx: Ctx }) {
  const list = useList(ctx, (cursor) => ctx.client.load.invoices({ cursor, limit: 25 }), { invoices: ctx.demo?.invoices ?? [], page: demoPage(ctx.demo?.invoices.length ?? 0) }, []);
  const [selected, setSelected] = useState<string | null>(null);
  const [billing, setBilling] = useState<BillingSubject | null>(null);
  return (
    <>
      <Panel title="Registre" intro="Documents émis uniquement à partir d’un émetteur réel, d’un paiement confirmé et de coordonnées de facturation renseignées. Un document ne se supprime pas : il se corrige par avoir.">
        {list.loading && !list.data ? <Loading /> : list.error && !list.data ? <ErrorBox message={list.error} onRetry={list.reload} /> : !list.data?.invoices.length ? <EmptyState title="Aucun document">Vérifiez d’abord les conditions d’émission pour un paiement confirmé.</EmptyState> : (
          <div className={styles.tableWrap}><table className={styles.table}><caption className={styles.srOnly}>Factures et avoirs</caption>
            <thead><tr><th>Numéro</th><th>Type</th><th>Émetteur</th><th>Destinataire</th><th className={styles.num}>HT</th><th className={styles.num}>TVA</th><th className={styles.num}>TTC</th><th>Émis</th><th>Document</th></tr></thead>
            <tbody>{list.data.invoices.map((i) => <tr key={i.id}><td className={styles.mono}><button type="button" className="text-button" onClick={() => setSelected(i.id)}>{i.number}</button>{i.related_invoice_id && <div>corrige une facture</div>}<DossierLink ctx={ctx} id={i.intervention_id} attr="data-finance-open-dossier" /></td><td>{i.kind === "invoice" ? "Facture" : "Avoir"} · {i.basis === "service" ? "prestation" : "commission"}</td><td>{i.issuer.legal_name}</td><td>{i.recipient.name ?? i.recipient.legal_name}</td><td className={styles.num}>{money(i.subtotal_cents)}</td><td className={styles.num}>{money(i.tax_cents)} ({Number(i.tax_rate)} %)</td><td className={styles.num}>{money(i.total_cents)}</td><td>{dateTime(i.issued_at)}</td><td><DocumentLinks ctx={ctx} invoiceId={i.id} /></td></tr>)}</tbody></table></div>
        )}
        {list.data && list.pager(list.data.page)}
      </Panel>
      {selected && <InvoiceDetail key={selected} ctx={ctx} id={selected} onClose={() => setSelected(null)} />}
      {ctx.canWrite && <IssueForm ctx={ctx} onIssued={list.reload} onBilling={setBilling} />}
      {ctx.canWrite && <CreditNoteForm ctx={ctx} invoices={(list.data?.invoices ?? []).filter((i) => i.kind === "invoice")} onIssued={list.reload} />}
      {ctx.canWrite && <BillingContactForm key={billing ? `${billing.subject_kind}:${billing.subject_id}` : "free"} ctx={ctx} subject={billing} />}
      <Message>{ctx.rendering ? "Les PDF reprennent le document tel qu’il a été émis ; chaque lien est privé et réservé aux personnes habilitées à la finance." : "PDF non disponible ici ; ce registre affiche les données exactes du document."}</Message>
    </>
  );
}
const BASIS_LABEL = { service: "Prestation (émetteur : artisan)", platform_commission: "Commission (émetteur : plateforme)" } as const;
export function issueSummary(basis: keyof typeof BASIS_LABEL, paymentId: string, a: PreviewAmounts): string[] {
  return [`Base : ${BASIS_LABEL[basis]}`, `Paiement : ${paymentId}`, `TTC ${money(a.total_cents)} · TVA ${money(a.tax_cents)} · HT ${money(a.subtotal_cents)}`];
}
/** Readiness outcome: missing reasons (translated), or amounts from the server, or a blocking
 *  « amounts unavailable » — never a substituted 0 and then no « Émettre ». */
export function ReadinessResult({ readiness, paymentId, paymentLabel, busy, onIssue, onRecheck, onBilling }: { readiness: InvoiceReadiness; paymentId: string; paymentLabel?: string; busy: boolean; onIssue: (a: PreviewAmounts) => void; onRecheck: () => void; onBilling?: (subject: BillingSubject) => void }) {
  const subject = readiness.preview?.billing_subject ?? null;
  const billing = subject && onBilling ? <div className={styles.actions}><button type="button" className={styles.button} onClick={() => onBilling(subject)} data-finance-billing-subject={subject.subject_id}>{subject.recorded ? "Voir" : "Renseigner"} les coordonnées de facturation{subject.name ? ` de ${subject.name}` : ""}</button></div> : null;
  if (!readiness.ready) return <div className={styles.danger} role="alert"><strong>Émission impossible</strong><ul>{readiness.missing.map((m) => <li key={m}>{MISSING_LABEL[m] ?? MISSING_FALLBACK}{m === "billing_contact" && subject?.name ? ` : ${subject.name}${subject.subject_kind === "organization" ? " (organisation)" : ""}` : ""}</li>)}</ul>{readiness.missing.includes("billing_contact") && billing}</div>;
  const amounts = previewAmounts(readiness.preview);
  if (!amounts)
    return (
      <div className={styles.danger} role="alert" data-finance-preview-missing="">
        <strong>{PREVIEW_UNAVAILABLE}</strong>
        <div className={styles.actions}><button type="button" className={styles.button} disabled={busy} onClick={onRecheck}>Vérifier les conditions</button></div>
      </div>
    );
  return (
    <div className={styles.card}>
      <strong>Conditions réunies pour le paiement <span className={styles.mono}>{paymentLabel || shortId(paymentId)}</span></strong>
      <dl className={styles.kv}><dt>TTC</dt><dd>{money(amounts.total_cents)}</dd><dt>TVA</dt><dd>{money(amounts.tax_cents)}</dd><dt>HT</dt><dd>{money(amounts.subtotal_cents)}</dd>{readiness.preview.vat_exemption_note && <><dt>Mention de TVA</dt><dd>{readiness.preview.vat_exemption_note}</dd></>}</dl>
      {readiness.warnings?.includes("vat_exemption_note_missing") && <p className={styles.alert} role="note" data-finance-vat-warning="">Cette facture est à 0 % de TVA et l’artisan n’a pas renseigné la mention qui l’explique. Elle peut être émise, mais sans cette mention, et une facture émise ne se modifie pas. Demandez d’abord à l’artisan de compléter son profil.</p>}
      {billing}
      <div className={styles.actions}><button type="button" className={`${styles.button} ${styles.primary}`} disabled={busy} onClick={() => onIssue(amounts)}>Émettre</button></div>
    </div>
  );
}
const cashInvoiceRows = z.object({ payments: z.array(z.object({
  payment_id: z.uuid(), intervention_id: z.uuid(), amount_cents: z.number().int().positive(),
  paid_at: z.iso.datetime({ offset: true }),
})) });
export async function readCashInvoicePayments(read: (path:string)=>Promise<unknown> = api) {
  const result = cashInvoiceRows.safeParse(await read("/api/artisan-dues?invoice=1"));
  if (!result.success) throw Error("Les commissions en espèces n’ont pas pu être vérifiées.");
  return result.data.payments.map(row=>({
    id: row.payment_id,
    label: `${orderReference(row.intervention_id)} · ${money(row.amount_cents)} hors frais SEPA · ${dateTime(row.paid_at)}`,
  }));
}

// Exclusive to commission invoices. A cash declaration never enters the card/refund picker.
function CashInvoicePicker({ctx,value,error,onPick}:{
  ctx:Ctx; value:string; error:string; onPick:(id:string,label:string)=>void;
}) {
  const list=useLoad(async()=>{
    try { return await readCashInvoicePayments(); }
    catch(issue) {
      if (issue instanceof ApiRequestError && platformMfaRequired(issue.status,issue))
        await ctx.act(async()=>{throw issue;},"");
      throw issue;
    }
  },[ctx.scopeKey,ctx.mfaPending]);
  if (list.error) return <ErrorBox message={list.error} onRetry={list.reload}/>;
  if (list.loading) return <Loading label="Lecture des commissions prélevées…"/>;
  if (!list.data?.length) return <Message>Aucune commission sur espèces avec prélèvement confirmé.</Message>;
  return <Field full label="Commission sur espèces prélevée" error={error} hint="Le montant facturable exclut les frais de prélèvement SEPA.">
    <select value={value} disabled={ctx.busy} data-cash-invoice-picker="" onChange={event=>{
      const choice=list.data?.find(row=>row.id===event.target.value);
      onPick(choice?.id??"",choice?.label??"");
    }}>
      <option value="">Sélectionner…</option>
      {list.data.map(row=><option key={row.id} value={row.id}>{row.label}</option>)}
    </select>
  </Field>;
}
export function IssueForm({ ctx, onIssued, onBilling }: { ctx: Ctx; onIssued: () => void; onBilling: (subject: BillingSubject) => void }) {
  const [basis, setBasis] = useState<"service" | "platform_commission">("service"); const [paymentId, setPaymentId] = useState(""); const [error, setError] = useState(""); const [requestId, setRequestId] = useState(newRequestId);
  const [paymentLabel, setPaymentLabel] = useState("");
  const [cashInvoice,setCashInvoice] = useState(false);
  // Readiness is bound to the exact target it was requested for (payment, basis, scope); a late result for another target is discarded.
  const [model, setModel] = useState(EMPTY_READINESS);
  const [confirm, setConfirm] = useState<Confirmation<{ request_id: string; basis: typeof basis; payment_id: string }>>(null);
  const target = (): ReadinessTarget => ({ payment_id: paymentId.trim().toLowerCase(), basis, scope_key: ctx.scopeKey });
  const onInput = (next: { basis?: typeof basis; paymentId?: string }) => { setConfirm(null); const b = next.basis ?? basis, p = next.paymentId ?? paymentId; if (next.basis) setBasis(next.basis); if (next.paymentId !== undefined) setPaymentId(next.paymentId); setModel((m) => readinessReduce(m, { type: "input", target: { payment_id: p.trim().toLowerCase(), basis: b, scope_key: ctx.scopeKey } })); };
  function selectPayment(id:string,label:string) {
    setPaymentLabel(label); setError(""); onInput({paymentId:id});
  }
  function changeSource(nextBasis:typeof basis, cash:boolean) {
    setCashInvoice(cash);setError("");setPaymentLabel("");onInput({basis:nextBasis,paymentId:""});
  }
  const check = () => {
    if (!UUID_RE.test(paymentId.trim())) { setError("Choisissez le dossier réglé."); return; }
    setError(""); setConfirm(null); const t = target(), fingerprint = readinessFingerprint(t);
    setModel((m) => readinessReduce(m, { type: "check", target: t }));
    void ctx.act(async () => {
      try { const r: InvoiceReadiness | null = await ctx.client.command.invoiceReadiness({ basis: t.basis, payment_id: t.payment_id }); if (r) setModel((m) => readinessReduce(m, { type: "result", fingerprint, readiness: r })); else setModel((m) => readinessReduce(m, { type: "fail", fingerprint })); return r; }
      catch (e) { setModel((m) => readinessReduce(m, { type: "fail", fingerprint })); throw e; }
    }, "Conditions vérifiées.");
  };
  const readiness = model.readiness, bound = model.target, stale = readinessFingerprint(target()) !== model.current;
  return (
    <Panel title="Émettre une facture" intro="Vérifiez d’abord les conditions ; rien n’est inventé pour les données manquantes.">
      <form className={styles.form} noValidate onSubmit={(e) => { e.preventDefault(); check(); }}>
        <Field label="Base"><select value={basis} disabled={ctx.busy} onChange={(e) => changeSource(e.target.value as typeof basis,false)}><option value="service">Prestation (émetteur : artisan)</option><option value="platform_commission">Commission (émetteur : plateforme)</option></select></Field>
        {basis === "platform_commission" && !ctx.demo && <Field label="Origine de la commission">
          <select value={cashInvoice?"cash":"card"} disabled={ctx.busy} onChange={event=>changeSource(basis,event.target.value==="cash")}>
            <option value="card">Paiement par carte</option>
            <option value="cash">Espèces avec prélèvement confirmé</option>
          </select>
        </Field>}
        {basis === "platform_commission" && cashInvoice && !ctx.demo
          ? <CashInvoicePicker ctx={ctx} value={paymentId} error={error} onPick={selectPayment}/>
          : <PaymentPicker ctx={ctx} value={paymentId} disabled={ctx.busy} error={error} onPick={selectPayment}/>}
        <div className={`${styles.actions} ${styles.full}`}><button type="submit" className={styles.button} disabled={ctx.busy}>{model.pending ? "Vérification…" : "Vérifier les conditions"}</button></div>
      </form>
      {readiness && bound && !stale && !confirm && (
        <ReadinessResult
          readiness={readiness}
          paymentId={bound.payment_id}
          paymentLabel={paymentLabel}
          busy={ctx.busy}
          onRecheck={check}
          onBilling={onBilling}
          onIssue={(amounts) => setConfirm(openConfirmation({ request_id: requestId, basis: bound.basis, payment_id: bound.payment_id }, [...(readiness.preview.billing_subject?.name ? [`Facture pour : ${readiness.preview.billing_subject.name}`] : []), ...issueSummary(bound.basis, paymentLabel, amounts)]))}
        />
      )}
      {confirm && (
        <ConfirmBox
          title="Confirmer l’émission de la facture"
          summary={confirm.summary}
          confirmLabel="Confirmer l’émission"
          busy={ctx.busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() => ctx.act(() => ctx.client.command.issueInvoice({ ...confirm.payload }), "Facture émise et inscrite au journal.", () => { setConfirm(null); setModel(EMPTY_READINESS); setRequestId(newRequestId()); onIssued(); })}
        />
      )}
    </Panel>
  );
}
function CreditNoteForm({ ctx, invoices, onIssued }: { ctx: Ctx; invoices: Invoice[]; onIssued: () => void }) {
  const [invoiceId, setInvoiceIdRaw] = useState(""); const [amount, setAmountRaw] = useState(""); const [reason, setReasonRaw] = useState(""); const [errors, setErrors] = useState<Record<string, string>>({}); const [requestId, setRequestId] = useState(newRequestId);
  const [confirm, setConfirm] = useState<Confirmation<{ request_id: string; invoice_id: string; amount_cents: number; reason: string }>>(null);
  // Any field change cancels an open confirmation (its payload was frozen when it opened).
  const setInvoiceId = (v: string) => { setConfirm(null); setInvoiceIdRaw(v); };
  const setAmount = (v: string) => { setConfirm(null); setAmountRaw(v); };
  const setReason = (v: string) => { setConfirm(null); setReasonRaw(v); };
  return (
    <Panel title="Émettre un avoir" intro="Plafonné au solde restant de la facture ; TVA au prorata.">
      <form className={styles.form} noValidate onSubmit={(e) => { e.preventDefault(); const next: Record<string, string> = {}; if (!UUID_RE.test(invoiceId.trim())) next.invoice = "Code de la facture invalide."; const cents = validateAmountCents(amount, 10000000); if ("error" in cents) next.amount = cents.error; const r = validateText(reason, 10, 1000, "Motif"); if (r) next.reason = r; setErrors(next); if (Object.keys(next).length || "error" in cents) return; const invoice_id = invoiceId.trim().toLowerCase(); setConfirm(openConfirmation({ request_id: requestId, invoice_id, amount_cents: cents.cents, reason: reason.trim() }, [`Facture : ${invoices.find((i) => i.id === invoice_id)?.number ?? invoice_id}`, `Montant TTC de l’avoir : ${money(cents.cents)}`, `Motif : ${reason.trim()}`])); }}>
        <Field label="Choisir une facture" hint="Factures de la page affichée dans le registre ci-dessus."><select value={invoices.some((i) => i.id === invoiceId.trim().toLowerCase()) ? invoiceId.trim().toLowerCase() : ""} disabled={ctx.busy || !invoices.length} onChange={(e) => e.target.value && setInvoiceId(e.target.value)} data-credit-invoice-picker=""><option value="">{invoices.length ? "Sélectionner…" : "Aucune facture sur cette page"}</option>{invoices.map((i) => <option key={i.id} value={i.id}>{`${i.number} · ${i.recipient.name ?? i.recipient.legal_name ?? ""} · ${money(i.total_cents)}`}</option>)}</select></Field>
        <Field label="Code de la facture" error={errors.invoice}><input value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} autoComplete="off" /></Field>
        <Field label="Montant TTC (€)" error={errors.amount}><input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" /></Field>
        <Field label="Motif" error={errors.reason} full><textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} /></Field>
        <div className={`${styles.actions} ${styles.full}`}><button type="submit" className={`${styles.button} ${styles.primary}`} disabled={ctx.busy || Boolean(confirm)}>Émettre l’avoir</button></div>
      </form>
      {confirm && (
        <ConfirmBox
          title="Confirmer l’émission de l’avoir"
          summary={confirm.summary}
          confirmLabel="Confirmer l’avoir"
          busy={ctx.busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() => ctx.act(() => ctx.client.command.issueCreditNote({ ...confirm.payload }), "Avoir émis et inscrit au journal.", () => { setConfirm(null); setAmountRaw(""); setReasonRaw(""); setRequestId(newRequestId()); onIssued(); })}
        />
      )}
    </Panel>
  );
}
function BillingContactForm({ ctx, subject: chosen }: { ctx: Ctx; subject: BillingSubject | null }) {
  // p6.7 — opened from « Émettre une facture »: the person concerned is already filled in, and the
  // address of the intervention is only a proposal to check, never recorded by itself.
  const [kind, setKind] = useState<"profile" | "organization">(chosen?.subject_kind ?? "profile"); const [subject, setSubject] = useState(chosen?.subject_id ?? ""); const [legalName, setLegalName] = useState(chosen && !chosen.recorded ? chosen.name ?? "" : ""); const [address, setAddress] = useState(chosen && !chosen.recorded ? chosen.suggested_address ?? "" : ""); const [siret, setSiret] = useState(""); const [vat, setVat] = useState(""); const [version, setVersion] = useState<number | null>(null); const [errors, setErrors] = useState<Record<string, string>>({});
  const load = () => { if (!UUID_RE.test(subject.trim())) { setErrors({ subject: "Code invalide." }); return; } setErrors({}); void ctx.act(async () => { const r = await ctx.client.load.billingContact(kind, subject.trim().toLowerCase()); if (r) { const c = r.billing_contact; setLegalName(c?.legal_name ?? ""); setAddress(c?.address ?? ""); setSiret(c?.siret ?? ""); setVat(c?.vat_number ?? ""); setVersion(c?.version ?? null); } return r; }, "Coordonnées chargées."); };
  const top = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!chosen) return;
    top.current?.scrollIntoView?.({ block: "start" });
    top.current?.focus();
    if (chosen.recorded) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div ref={top} tabIndex={-1} data-finance-billing-form={chosen?.subject_id ?? ""}>
    <Panel title={chosen?.name ? `Coordonnées de facturation de ${chosen.name}` : "Coordonnées de facturation"} intro={chosen && !chosen.recorded ? "Le nom et l’adresse de l’intervention sont proposés : vérifiez-les avec la personne, corrigez-les si besoin, puis enregistrez. Rien n’est enregistré sans vous." : "Nom et adresse écrits sur la facture. Le plus simple : vérifiez d’abord un paiement dans « Émettre une facture », la personne concernée est alors remplie ici."}>
      <form className={styles.form} noValidate onSubmit={(e) => { e.preventDefault(); const next: Record<string, string> = {}; if (!UUID_RE.test(subject.trim())) next.subject = "Code invalide."; const n = validateText(legalName, 1, 160, "Raison sociale"); if (n) next.legalName = n; const a = validateText(address, 5, 500, "Adresse"); if (a) next.address = a; if (siret && !/^[0-9]{14}$/.test(siret)) next.siret = "14 chiffres attendus."; if (vat && !/^[A-Z]{2}[0-9A-Z]{2,13}$/.test(vat)) next.vat = "Numéro de TVA invalide."; setErrors(next); if (Object.keys(next).length) return; void ctx.act(() => ctx.client.command.setBillingContact({ subject_kind: kind, subject_id: subject.trim().toLowerCase(), legal_name: legalName.trim(), address: address.trim(), siret: siret || null, vat_number: vat || null, expected_version: version }), "Coordonnées enregistrées et inscrites au journal.", () => setVersion((v) => (v ?? 0) + 1)); }}>
        <Field label="Facturer"><select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="profile">Une personne</option><option value="organization">Une organisation</option></select></Field>
        <Field label="Code du compte ou de l’organisation" error={errors.subject}><span className={styles.actions}><input value={subject} onChange={(e) => setSubject(e.target.value)} autoComplete="off" /><button type="button" className={styles.button} onClick={load} disabled={ctx.busy}>Charger</button></span></Field>
        <Field label="Raison sociale ou nom" error={errors.legalName}><input value={legalName} onChange={(e) => setLegalName(e.target.value)} maxLength={160} /></Field>
        <Field label="Adresse de facturation" error={errors.address}><input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={500} /></Field>
        <Field label="SIRET (facultatif)" error={errors.siret}><input value={siret} onChange={(e) => setSiret(e.target.value)} inputMode="numeric" /></Field>
        <Field label="N° TVA (facultatif)" error={errors.vat}><input value={vat} onChange={(e) => setVat(e.target.value.toUpperCase())} /></Field>
        <div className={`${styles.actions} ${styles.full}`}><button type="submit" className={`${styles.button} ${styles.primary}`} disabled={ctx.busy}>{version ? `Mettre à jour (version ${version})` : "Enregistrer"}</button></div>
      </form>
    </Panel>
    </div>
  );
}

// ---- Refund requests -----------------------------------------------------------------------
function Refunds({ ctx }: { ctx: Ctx }) {
  const [status, setStatus] = useState("");
  const list = useList(ctx, (cursor) => ctx.client.load.refundRequests({ status: status || null, cursor, limit: 25 }), { requests: ctx.demo?.refundRequests ?? [], page: demoPage(ctx.demo?.refundRequests.length ?? 0) }, [status]);
  const [decision, setDecision] = useState<{ id: string; action: "approve" | "reject" | "cancel"; note: string; error: string } | null>(null);
  return (
    <>
      <p className={styles.alert} role="note">
        {ctx.refundExecution
          ? "Une demande approuvée n’est pas un remboursement effectué : seul un remboursement confirmé par la plateforme (exécution réussie et demande soldée) l’est."
          : refundExecutionMessage(ctx.paymentProvider)}
      </p>
      <Panel title="Demandes de remboursement" action={<div className={styles.toolbar}><label>Statut<select value={status} onChange={(e) => { setStatus(e.target.value); list.resetCursor(); }}><option value="">Tous</option>{(["requested", "approved", "rejected", "cancelled", "settled"] as const).map((s) => <option key={s} value={s}>{refundStatusLabel(s)}</option>)}</select></label></div>}>
        {list.loading && !list.data ? <Loading /> : list.error && !list.data ? <ErrorBox message={list.error} onRetry={list.reload} /> : !list.data?.requests.length ? <EmptyState title="Aucune demande">Une demande se crée pour un paiement confirmé, dans la limite du montant réglé.</EmptyState> : (
          <ul className={styles.list}>{list.data.requests.map((r) => (
            <li key={r.id} className={styles.card}>
              <div className={styles.panelHead}><strong>{money(r.amount_cents, r.currency)}{r.client_name ? ` · ${r.client_name}` : ""}</strong><span className={`tag ${r.status === "settled" ? "tag-green" : r.status === "approved" ? "tag-blue" : r.status === "requested" ? "tag-amber" : ""}`}>{refundStatusLabel(r.status)}</span></div>
              <p className={styles.hint}>{r.reason}</p>
              <dl className={styles.kv}><dt>Paiement</dt><dd><PaymentOf ctx={ctx} row={r} attr="data-refund-open-dossier" /></dd><dt>Demandée</dt><dd>{dateTime(r.created_at)} · version {r.version}</dd>{r.decided_at && <><dt>Décision</dt><dd>{dateTime(r.decided_at)}{r.decision_note && ` — ${r.decision_note}`}</dd></>}{r.settled_at && <><dt>Confirmé</dt><dd>{dateTime(r.settled_at)} · réf. {r.provider_reference}</dd></>}</dl>
              {ctx.canWrite && refundActions(r.status).length > 0 && (decision?.id === r.id
                ? <form className={styles.form} noValidate onSubmit={(e) => { e.preventDefault(); const err = validateRefundDecision({ action: decision.action, note: decision.note }); if (err) { setDecision({ ...decision, error: err }); return; } void ctx.act(() => ctx.client.command.decideRefund(r.id, { action: decision.action, expected_version: r.version, note: decision.note.trim() }), "Décision enregistrée. Aucun montant n’a été remboursé.", () => { setDecision(null); list.reload(); }); }}>
                  <Field label="Décision"><select value={decision.action} onChange={(e) => setDecision({ ...decision, action: e.target.value as typeof decision.action })}>{refundActions(r.status).map((a) => <option key={a} value={a}>{{ approve: "Approuver (sans exécution)", reject: "Rejeter", cancel: "Annuler la demande" }[a]}</option>)}</select></Field>
                  <Field label="Note" error={decision.error} full><textarea value={decision.note} onChange={(e) => setDecision({ ...decision, note: e.target.value })} maxLength={1000} /></Field>
                  <div className={`${styles.actions} ${styles.full}`}><button type="submit" className={`${styles.button} ${styles.primary}`} disabled={ctx.busy}>Confirmer</button><button type="button" className={styles.button} onClick={() => setDecision(null)}>Fermer</button></div>
                </form>
                : <div className={styles.actions}><button type="button" className={styles.button} onClick={() => setDecision({ id: r.id, action: refundActions(r.status)[0], note: "", error: "" })}>Décider</button></div>)}
              {(r.status === "approved" || r.status === "settled") && (
                <RefundExecutionPanel
                  request={{ id: r.id, payment_id: r.payment_id, amount_cents: r.amount_cents, currency: r.currency, status: r.status, version: r.version }}
                  capability={ctx.refundExecution}
                  context={{ userId: () => ctx.userId, generation: () => 0 }}
                  demo={Boolean(ctx.demo)}
                />
              )}
            </li>))}</ul>
        )}
        {list.data && list.pager(list.data.page)}
      </Panel>
      {ctx.canWrite && <RefundForm ctx={ctx} onCreated={list.reload} />}
    </>
  );
}
function RefundForm({ ctx, onCreated }: { ctx: Ctx; onCreated: () => void }) {
  // The typed values live in the view (ctx.refundDraft): an MFA demand keeps them, with the same request id.
  const { paymentId, amount, reason, requestId } = ctx.refundDraft;
  const patch = (next: Partial<RefundDraft>) => ctx.setRefundDraft({ ...ctx.refundDraft, ...next });
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <Panel title="Nouvelle demande" intro="Créer une demande n’exécute aucun remboursement.">
      <form className={styles.form} noValidate onSubmit={(e) => { e.preventDefault(); const next: Record<string, string> = {}; if (!UUID_RE.test(paymentId.trim())) next.payment = "Choisissez le dossier réglé."; const cents = validateAmountCents(amount, 10000000); if ("error" in cents) next.amount = cents.error; const r = validateText(reason, 10, 2000, "Motif"); if (r) next.reason = r; setErrors(next); if (Object.keys(next).length || "error" in cents) return; void ctx.act(() => ctx.client.command.requestRefund({ request_id: requestId, payment_id: paymentId.trim().toLowerCase(), amount_cents: cents.cents, reason: reason.trim() }), "Demande enregistrée (statut : demandée).", () => { ctx.setRefundDraft({ paymentId, paymentLabel: ctx.refundDraft.paymentLabel, amount: "", reason: "", requestId: newRequestId() }); onCreated(); }); }}>
        <PaymentPicker ctx={ctx} value={paymentId} selectedLabel={ctx.refundDraft.paymentLabel} error={errors.payment} onPick={(id, paymentLabel) => { setErrors({ ...errors, payment: "" }); patch({ paymentId: id, paymentLabel }); }} />
        <Field label="Montant (€)" error={errors.amount}><input value={amount} onChange={(e) => patch({ amount: e.target.value })} inputMode="decimal" /></Field>
        <Field label="Motif" error={errors.reason} full><textarea value={reason} onChange={(e) => patch({ reason: e.target.value })} maxLength={2000} /></Field>
        {ctx.mfaPending && <p className={`${styles.alert} ${styles.full}`} role="status" data-refund-mfa-pending="">Votre saisie est conservée. {PLATFORM_MFA_MESSAGE} La vérification se fait dans le cadre affiché en haut de cet onglet ; enregistrez ensuite à nouveau la demande.</p>}
        <div className={`${styles.actions} ${styles.full}`}><button type="submit" className={`${styles.button} ${styles.primary}`} disabled={ctx.busy}>Enregistrer la demande</button></div>
      </form>
    </Panel>
  );
}

// ---- Disputes -------------------------------------------------------------------------------
function Disputes({ ctx }: { ctx: Ctx }) {
  const [status, setStatus] = useState("");
  const list = useList(ctx, (cursor) => ctx.client.load.disputes({ status: status || null, cursor, limit: 25 }), { disputes: ctx.demo?.disputes ?? [], page: demoPage(ctx.demo?.disputes.length ?? 0) }, [status]);
  const [decision, setDecision] = useState<{ id: string; action: "review" | "resolve" | "close"; outcome: DisputeOutcome; refund: string; note: string; error: string } | null>(null);
  return (
    <>
      <Panel title="Litiges" action={<div className={styles.toolbar}><label>Statut<select value={status} onChange={(e) => { setStatus(e.target.value); list.resetCursor(); }}><option value="">Tous</option>{(["open", "under_review", "resolved", "closed"] as const).map((s) => <option key={s} value={s}>{DISPUTE_LABEL[s]}</option>)}</select></label></div>}>
        {list.loading && !list.data ? <Loading /> : list.error && !list.data ? <ErrorBox message={list.error} onRetry={list.reload} /> : !list.data?.disputes.length ? <EmptyState title="Aucun litige" /> : (
          <ul className={styles.list}>{list.data.disputes.map((d) => (
            <li key={d.id} className={styles.card}>
              <div className={styles.panelHead}><strong>{d.subject}</strong><span className="tag">{DISPUTE_LABEL[d.status]}</span></div>
              <p className={styles.hint}>{d.description}</p>
              <dl className={styles.kv}><dt>Origine</dt><dd>{{ client: "Client", artisan: "Artisan", platform: "Plateforme" }[d.origin]} · version {d.version}</dd><dt>Dossier</dt><dd><PaymentOf ctx={ctx} row={d} attr="data-dispute-open-dossier" /></dd>{d.resolved_at && <><dt>Issue</dt><dd>{[{ none: d.status === "closed" ? "clos sans suite" : "", refund_requested: "remboursement demandé", no_refund: "sans remboursement", other: "autre" }[d.outcome], d.resolution_note.trim()].filter(Boolean).join(" — ") || "—"}</dd></>}</dl>
              {ctx.canWrite && disputeActions(d.status).length > 0 && (decision?.id === d.id
                ? <form className={styles.form} noValidate onSubmit={(e) => { e.preventDefault(); const err = validateDisputeDecision({ action: decision.action, note: decision.note, outcome: decision.action === "resolve" ? decision.outcome : null, refund_request_id: decision.action === "resolve" && decision.refund ? decision.refund : null }) ?? (decision.refund && !UUID_RE.test(decision.refund.trim()) ? "Code de la demande invalide." : null); if (err) { setDecision({ ...decision, error: err }); return; } void ctx.act(() => ctx.client.command.decideDispute(d.id, { action: decision.action, expected_version: d.version, note: decision.note.trim(), outcome: decision.action === "resolve" ? decision.outcome : undefined, refund_request_id: decision.action === "resolve" && decision.refund ? decision.refund.trim().toLowerCase() : null }), "Décision enregistrée.", () => { setDecision(null); list.reload(); }); }}>
                  <Field label="Action"><select value={decision.action} onChange={(e) => setDecision({ ...decision, action: e.target.value as typeof decision.action })}>{disputeActions(d.status).map((a) => <option key={a} value={a}>{{ review: "Passer en examen", resolve: "Résoudre", close: "Clore sans suite" }[a]}</option>)}</select></Field>
                  {decision.action === "resolve" && <Field label="Issue"><select value={decision.outcome} onChange={(e) => setDecision({ ...decision, outcome: e.target.value as DisputeOutcome })}><option value="none">Choisir…</option><option value="refund_requested">Remboursement demandé</option><option value="no_refund">Sans remboursement</option><option value="other">Autre</option></select></Field>}
                  {decision.action === "resolve" && decision.outcome === "refund_requested" && <RefundRequestPicker ctx={ctx} paymentId={d.payment_id} value={decision.refund} onPick={(refund) => setDecision({ ...decision, refund })} />}
                  <Field label="Note" error={decision.error} full><textarea value={decision.note} onChange={(e) => setDecision({ ...decision, note: e.target.value })} maxLength={2000} /></Field>
                  <div className={`${styles.actions} ${styles.full}`}><button type="submit" className={`${styles.button} ${styles.primary}`} disabled={ctx.busy}>Confirmer</button><button type="button" className={styles.button} onClick={() => setDecision(null)}>Fermer</button></div>
                </form>
                : <div className={styles.actions}><button type="button" className={styles.button} onClick={() => setDecision({ id: d.id, action: disputeActions(d.status)[0], outcome: "none", refund: "", note: "", error: "" })}>Décider</button></div>)}
            </li>))}</ul>
        )}
        {list.data && list.pager(list.data.page)}
      </Panel>
      {ctx.canWrite && <DisputeForm ctx={ctx} onCreated={list.reload} />}
    </>
  );
}
/** The refund requests of the disputed payment: their identifiers are written nowhere else. */
function RefundRequestPicker({ ctx, paymentId, value, onPick }: { ctx: Ctx; paymentId: string; value: string; onPick: (id: string) => void }) {
  const list = useLoad(() => (ctx.demo ? Promise.resolve({ requests: [] as RefundRequest[], page: demoPage(0) }) : ctx.client.load.refundRequests({ payment_id: paymentId, cursor: null, limit: 100 })), [ctx.demo, paymentId]);
  const requests = list.data?.requests ?? [];
  return (
    <Field label="Demande de remboursement liée" full hint={list.data && !requests.length ? "Aucune demande pour ce paiement : créez-la d’abord dans l’onglet « Remboursements »." : undefined} error={list.error && !list.data ? list.error : undefined}>
      <select value={value} disabled={!requests.length} onChange={(e) => onPick(e.target.value)} data-refund-request-picker="">
        <option value="">{list.loading && !list.data ? "Lecture des demandes…" : "Choisir…"}</option>
        {requests.map((r) => <option key={r.id} value={r.id}>{`${money(r.amount_cents, r.currency)} · ${refundStatusLabel(r.status)} · ${dateTime(r.created_at)}`}</option>)}
      </select>
    </Field>
  );
}
function DisputeForm({ ctx, onCreated }: { ctx: Ctx; onCreated: () => void }) {
  const [paymentId, setPaymentId] = useState(""); const [origin, setOrigin] = useState<"client" | "artisan" | "platform">("client"); const [subject, setSubject] = useState(""); const [description, setDescription] = useState(""); const [errors, setErrors] = useState<Record<string, string>>({}); const [requestId, setRequestId] = useState(newRequestId);
  return (
    <Panel title="Ouvrir un litige">
      <form className={styles.form} noValidate onSubmit={(e) => { e.preventDefault(); const next: Record<string, string> = {}; if (!UUID_RE.test(paymentId.trim())) next.payment = "Choisissez le dossier réglé."; const s = validateText(subject, 4, 160, "Objet"); if (s) next.subject = s; const d = validateText(description, 10, 4000, "Description"); if (d) next.description = d; setErrors(next); if (Object.keys(next).length) return; void ctx.act(() => ctx.client.command.openDispute({ request_id: requestId, payment_id: paymentId.trim().toLowerCase(), origin, subject: subject.trim(), description: description.trim() }), "Litige ouvert.", () => { setSubject(""); setDescription(""); setRequestId(newRequestId()); onCreated(); }); }}>
        <PaymentPicker ctx={ctx} value={paymentId} error={errors.payment} onPick={(id) => { setErrors({ ...errors, payment: "" }); setPaymentId(id); }} />
        <Field label="Origine"><select value={origin} onChange={(e) => setOrigin(e.target.value as typeof origin)}><option value="client">Client</option><option value="artisan">Artisan</option><option value="platform">Plateforme</option></select></Field>
        <Field label="Objet" error={errors.subject} full><input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={160} /></Field>
        <Field label="Description" error={errors.description} full><textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} /></Field>
        <div className={`${styles.actions} ${styles.full}`}><button type="submit" className={`${styles.button} ${styles.primary}`} disabled={ctx.busy}>Ouvrir</button></div>
      </form>
    </Panel>
  );
}

/** Commission VAT: empty = not configured (null, allowed); otherwise only a TAX_RATES value. */
export function commissionVatRate(raw: string): { ok: true; value: TaxRate | null } | { ok: false } {
  if (raw === "") return { ok: true, value: null };
  const rate = parseTaxRateInput(raw);
  return rate === null ? { ok: false } : { ok: true, value: rate };
}

const percentInput = (bps: number) => String(bps / 100).replace(".", ",");
/** The rate as a person writes it (« 12,5 »), never above the ceiling kept by the database. */
export function commissionRateBps(raw: string): { ok: true; bps: number } | { ok: false; error: string } {
  const text = raw.trim().replace(/\s*%$/, "").replace(",", ".");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return { ok: false, error: "Écrivez un pourcentage, avec deux chiffres au plus après la virgule. Exemple : 12,5" };
  const bps = Math.round(Number(text) * 100);
  return bps > COMMISSION_CEILING_BPS ? { ok: false, error: COMMISSION_CEILING_MESSAGE } : { ok: true, bps };
}
export function commissionSummary(bps: number, current: number | null, checkout: number | null): string[] {
  const lines = [`Nouveau taux : ${percentInput(bps)} %, soit ${money(bps)} sur un paiement de ${money(10000)}.`, current === null ? "Aucun taux n’était enregistré." : `Taux actuel : ${percentInput(current)} %, soit ${money(current)} sur ${money(10000)}.`];
  if (current !== null && Math.abs(bps - current) >= 500) lines.push("Attention : l’écart avec le taux actuel est important. Vérifiez que ce n’est pas une erreur de saisie.");
  if (bps === 0) lines.push("Attention, le taux de référence sera de 0 %.");
  lines.push(checkout === null ? "Le taux prélevé sur les paiements par carte se règle à part : il n’est pas modifié ici." : checkout === bps ? "C’est aussi le taux prélevé aujourd’hui sur les paiements par carte." : `Le taux prélevé sur les paiements par carte reste de ${percentInput(checkout)} % : ce réglage se change à part.`);
  return lines;
}

// ---- Settings (super admin) ----------------------------------------------------------------
function Settings({ ctx, onSaved }: { ctx: Ctx; onSaved: () => void }) {
  const settings = useLoad(() => (ctx.demo ? Promise.resolve({ invoice_issuer: null, commission_bps: null }) : ctx.client.load.settings()), [ctx.demo]);
  const [rate, setRateRaw] = useState(""); const [reason, setReasonRaw] = useState(""); const [issuer, setIssuer] = useState({ legal_name: "", siret: "", address: "", vat_number: "", commission_vat_rate: "" }); const [errors, setErrors] = useState<Record<string, string>>({}); const [seeded, setSeeded] = useState(false);
  const [rateConfirm, setRateConfirm] = useState<Confirmation<{ key: "commission_bps"; value: { bps: number }; expected_version: number | null; reason?: string }>>(null);
  if (settings.loading && !settings.data) return <Loading />;
  if (settings.error && !settings.data) return <ErrorBox message={settings.error} onRetry={settings.reload} />;
  const data = settings.data;
  const setRate = (v: string) => { setRateConfirm(null); setRateRaw(v); };
  const setReason = (v: string) => { setRateConfirm(null); setReasonRaw(v); };
  if (data && !seeded) { setSeeded(true); if (data.commission_bps) setRateRaw(percentInput(data.commission_bps.value.bps)); if (data.invoice_issuer) { const v = data.invoice_issuer.value; setIssuer({ legal_name: v.legal_name, siret: v.siret, address: v.address, vat_number: v.vat_number ?? "", commission_vat_rate: v.commission_vat_rate === null ? "" : String(v.commission_vat_rate) }); } }
  if (ctx.demo) return <ReadOnly reason="les paramètres ne sont pas modifiables en démonstration." />;
  if (!ctx.superAdmin) return <ReadOnly reason="les paramètres sont réservés aux super administrateurs." />;
  return (
    <>
      <Panel title="Taux de commission de la plateforme" intro="Ce paramètre de référence ne modifie ni le taux prélevé par carte ni les commissions historiques. Chaque transaction conserve son taux.">
        <form className={styles.form} noValidate onSubmit={(e) => {
          e.preventDefault();
          const parsed = commissionRateBps(rate);
          if (!parsed.ok) { setErrors({ rate: parsed.error }); return; }
          setErrors({});
          const current = data?.commission_bps ?? null;
          setRateConfirm(openConfirmation({ key: "commission_bps" as const, value: { bps: parsed.bps }, expected_version: current?.version ?? null, ...(reason.trim() ? { reason: reason.trim() } : {}) }, commissionSummary(parsed.bps, current?.value.bps ?? null, ctx.checkoutBps)));
        }}>
          <Field label="Taux (en %)" hint={`${data?.commission_bps ? `Taux actuel : ${percentInput(data.commission_bps.value.bps)} %.` : "Aucun taux enregistré."} Maximum ${COMMISSION_CEILING_BPS / 100} %. Exemple : 12,5`} error={errors.rate}><input value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" autoComplete="off" aria-invalid={Boolean(errors.rate)} data-commission-rate="" /></Field>
          <Field label="Raison du changement (facultatif)" hint="Conservée dans le journal d’audit."><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} data-commission-reason="" /></Field>
          <div className={`${styles.actions} ${styles.full}`}><button type="submit" className={`${styles.button} ${styles.primary}`} disabled={ctx.busy || Boolean(rateConfirm)}>Enregistrer</button></div>
        </form>
        {rateConfirm && (
          <ConfirmBox
            title="Confirmer le taux de commission"
            summary={rateConfirm.summary}
            confirmLabel="Confirmer le taux"
            busy={ctx.busy}
            onCancel={() => setRateConfirm(null)}
            onConfirm={() => ctx.act(() => ctx.client.command.setSetting({ ...rateConfirm.payload, value: { ...rateConfirm.payload.value } }), "Taux enregistré. Le changement est inscrit au journal d’audit.", () => { setRateConfirm(null); setReasonRaw(""); settings.reload(); onSaved(); })}
          />
        )}
      </Panel>
      <Panel title="Émetteur plateforme (factures de commission)" intro="Données légales saisies sous la responsabilité du super administrateur ; rien n’est pré-rempli.">
        <form className={styles.form} noValidate onSubmit={(e) => { e.preventDefault(); const next: Record<string, string> = {}; const n = validateText(issuer.legal_name, 1, 160, "Raison sociale"); if (n) next.legal_name = n; if (!/^[0-9]{14}$/.test(issuer.siret)) next.siret = "14 chiffres attendus."; const a = validateText(issuer.address, 5, 500, "Adresse"); if (a) next.address = a; if (issuer.vat_number && !/^[A-Z]{2}[0-9A-Z]{2,13}$/.test(issuer.vat_number)) next.vat_number = "Numéro de TVA invalide."; const vat = commissionVatRate(issuer.commission_vat_rate); if (!vat.ok) next.commission_vat_rate = "Taux non pris en charge."; setErrors(next); if (Object.keys(next).length) return; void ctx.act(() => ctx.client.command.setSetting({ key: "invoice_issuer", value: { legal_name: issuer.legal_name.trim(), siret: issuer.siret, address: issuer.address.trim(), vat_number: issuer.vat_number || null, commission_vat_rate: vat.ok ? vat.value : null }, expected_version: data?.invoice_issuer?.version ?? null }), "Émetteur enregistré et inscrit au journal.", () => { settings.reload(); onSaved(); }); }}>
          <Field label="Raison sociale" error={errors.legal_name}><input value={issuer.legal_name} onChange={(e) => setIssuer({ ...issuer, legal_name: e.target.value })} maxLength={160} /></Field>
          <Field label="SIRET" error={errors.siret}><input value={issuer.siret} onChange={(e) => setIssuer({ ...issuer, siret: e.target.value })} inputMode="numeric" /></Field>
          <Field label="Adresse" error={errors.address} full><input value={issuer.address} onChange={(e) => setIssuer({ ...issuer, address: e.target.value })} maxLength={500} /></Field>
          <Field label="N° TVA (facultatif)" error={errors.vat_number}><input value={issuer.vat_number} onChange={(e) => setIssuer({ ...issuer, vat_number: e.target.value.toUpperCase() })} /></Field>
          <Field label="TVA sur commission" hint="Vide = non configuré : aucune facture de commission possible." error={errors.commission_vat_rate}><select value={issuer.commission_vat_rate} onChange={(e) => setIssuer({ ...issuer, commission_vat_rate: e.target.value })}><option value="">Non configuré</option>{TAX_RATE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}{issuer.commission_vat_rate !== "" && !isTaxRate(Number(issuer.commission_vat_rate)) && <option value={issuer.commission_vat_rate}>{taxRateLabel(Number(issuer.commission_vat_rate))} (enregistré, non pris en charge)</option>}</select></Field>
          <div className={`${styles.actions} ${styles.full}`}><button type="submit" className={`${styles.button} ${styles.primary}`} disabled={ctx.busy}>{data?.invoice_issuer ? `Mettre à jour (version ${data.invoice_issuer.version})` : "Enregistrer"}</button></div>
        </form>
      </Panel>
    </>
  );
}
