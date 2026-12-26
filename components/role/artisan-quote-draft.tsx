"use client";
// Quote draft editor of the assigned artisan (contract WEB-PWA-QUOTE-DRAFT-001).
// Saving a draft is never sending it: publication is a distinct, explicit command. Every
// call goes through `session`; a 409 keeps the typed lines and offers an explicit reload.
// When the draft route is unavailable, the direct send editor (forms.QuoteEditor) remains.
// EXPLICIT-TAX (claim, Claude UI): rates come only from lib/tax-rates (TAX_RATES); never a default.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Session } from "../app/session-types";
import type { Line, Quote, QuoteDraftCommand, QuoteDraftEnvelope } from "../app/types";
import { Icon } from "../app/icons";
import { ConfirmAction, Field, Loader, Unavailable } from "../app/ui";
import { QuoteEditor } from "../app/forms";
import { dateTime, money, quoteRef } from "../app/format";
import styles from "./artisan-quote-draft.module.css";
import { quoteLineTotalCents, quoteTotals } from "./artisan-lists";
import { TAX_RATE_HINT, TAX_RATE_OPTIONS, TAX_RATE_PLACEHOLDER, TAX_RATE_REQUIRED, parseTaxRateInput, taxRateLabel, type TaxRate } from "../app/tax-rate";
import { QuoteGridPicker } from "../features/quote-grid/quote-grid";
import { COPY as GRID_COPY, type GridSource } from "../features/quote-grid/model";
import { VALIDITY_REQUIRED } from "../features/quote-documents/amendment-form";
import { defaultValidUntil, validateValidUntil } from "../../lib/features/quote-documents/validity";
import { URGENCY_SURCHARGE_PERCENT } from "../../shared/commercial-facts";
import { URGENCY_LINE_LABEL, URGENCY_REMINDER, isUrgencyLine, urgencySurchargeCents } from "../../shared/urgency-surcharge";

type EditLine = { label: string; quantity: string; price: string };
type LineErrors = { label?: string; quantity?: string; price?: string };
type Pending = "save" | "discard" | "send" | "reload" | null;
type Phase = "loading" | "unavailable" | "ready";
/** A 409 (or an externally published quote). `server` is set once the envelope has been
 *  re-read and differs from the typed lines: the artisan then chooses, never the browser. */
type Conflict = { message: string; server?: QuoteDraftEnvelope };

const MAX_LINES = 30;
const MAX_LABEL = 160;
const MAX_QUANTITY = 1000;
const MAX_PRICE_CENTS = 10_000_000;
const DEFAULT_LINES: EditLine[] = [
  { label: "Déplacement", quantity: "1", price: "0" },
  { label: "Main-d’œuvre", quantity: "1", price: "0" },
];

function fromLines(lines: Line[]): EditLine[] {
  return lines.map((l) => ({
    label: l.label,
    quantity: String(l.quantity),
    price: String(l.unit_price_cents / 100),
  }));
}
function parseQuantity(raw: string): number | null {
  if (!raw.trim()) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= MAX_QUANTITY ? n : null;
}
function parsePrice(raw: string): number | null {
  if (!raw.trim()) return null;
  const n = Number(raw.replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(n)) return null;
  const cents = Math.round(n * 100);
  return cents >= 0 && cents <= MAX_PRICE_CENTS ? cents : null;
}
// `strict` also flags empty numbers (after a save/send attempt); otherwise only typed values
// that cannot be saved are reported, so the artisan is not scolded while filling a line.
function lineErrors(l: EditLine, strict: boolean): LineErrors {
  const e: LineErrors = {};
  if (l.label.length > MAX_LABEL) e.label = `${MAX_LABEL} caractères maximum.`;
  if ((strict || l.quantity.trim()) && parseQuantity(l.quantity) === null)
    e.quantity = "Entier de 1 à 1 000.";
  if ((strict || l.price.trim()) && parsePrice(l.price) === null)
    e.price = "Montant de 0 à 100 000 € HT.";
  return e;
}
/** Lines as the contract expects them, or null when a typed value cannot be saved. */
function toLines(lines: EditLine[]): Line[] | null {
  const out: Line[] = [];
  for (const l of lines) {
    const quantity = parseQuantity(l.quantity);
    const unit_price_cents = parsePrice(l.price);
    if (quantity === null || unit_price_cents === null || l.label.length > MAX_LABEL) return null;
    out.push({ label: l.label, quantity, unit_price_cents });
  }
  return out;
}
/** cahier.4: adds or recalculates the urgency line, never twice; null when the other lines cannot be priced yet. */
export function withUrgencyLine(lines: EditLine[]): EditLine[] | null {
  const others = lines.filter((l) => !isUrgencyLine(l.label));
  const priced = toLines(others);
  const cents = priced && others.length < MAX_LINES ? urgencySurchargeCents(priced) : null;
  if (cents === null || cents > MAX_PRICE_CENTS) return null;
  return [...others, { label: URGENCY_LINE_LABEL, quantity: "1", price: String(cents / 100) }];
}
/** Removes template lines left unchanged at 0 € (never a line the artisan priced or renamed). */
export function withoutUnusedDefaults(lines: Line[]): Line[] {
  return lines.filter((l) => !(l.unit_price_cents === 0 && DEFAULT_LINES.some((d) => d.label === l.label)));
}
function sameDraft(a: Line[] | null, aTax: number | null, b: Line[], bTax: number | null) {
  if (!a || a.length !== b.length || aTax !== bTax) return false;
  return a.every((l, i) => {
    const other = b[i];
    return (
      !!other &&
      l.label === other.label &&
      l.quantity === other.quantity &&
      l.unit_price_cents === other.unit_price_cents
    );
  });
}
/** Newest quote still "sent" on the dossier, i.e. the proposal the client currently sees. */
function newestSent(quotes: Quote[], interventionId: string): Quote | undefined {
  return quotes
    .filter((q) => q.intervention_id === interventionId && q.status === "sent")
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
}
function taxLabel(rate: number | null) {
  return rate === null ? "TVA : taux à choisir" : `TVA ${taxRateLabel(rate)}`;
}
/** What still blocks publication (send). A draft may be SAVED with no rate; sending needs an
 *  explicit supported rate — never a default. */
export function publishBlockers(lines: Line[] | null, taxRate: TaxRate | null): string[] {
  const missing: string[] = [];
  if (!lines) missing.push("des quantités et prix valides");
  else {
    if (lines.length === 0) missing.push("au moins une ligne");
    if (lines.some((l) => !l.label.trim())) missing.push("un libellé sur chaque ligne");
    if (quoteTotals(lines, null).subtotal <= 0) missing.push("un total HT supérieur à zéro");
  }
  if (taxRate === null) missing.push("un taux de TVA");
  return missing;
}

function DraftSummary({
  rows,
  footer,
}: {
  rows: { label: string; detail: string }[];
  footer: string;
}) {
  return (
    <>
      {rows.length === 0 ? (
        <p className={styles.summaryEmpty}>Aucune ligne.</p>
      ) : (
        <ul className={styles.summary}>
          {rows.map((r, index) => (
            <li key={index}>
              {r.label}
              <span>{r.detail}</span>
            </li>
          ))}
        </ul>
      )}
      <p className={styles.summaryFooter}>{footer}</p>
    </>
  );
}

export function QuoteDraftEditor({
  session,
  interventionId,
  onPublished,
  replaces,
  urgent = false,
}: {
  session: Session;
  interventionId: string;
  /** Urgent request: the surcharge announced to the client is recalled and may be added in one tap. */
  urgent?: boolean;
  /** After a successful publication: the exact quote id when the server gives it, otherwise
   *  undefined and the caller selects the newest sent quote of the dossier. `validity`: whether the
   *  « valable jusqu’au » date was recorded with it (null: not applicable, demonstration). */
  onPublished: (quoteId: string | undefined, validity: "saved" | "failed" | null) => void;
  /** Sent quote that a publication from this editor replaces (dossier status "quoted"). */
  replaces?: Quote;
}) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [envelope, setEnvelope] = useState<QuoteDraftEnvelope | null>(null);
  const [lines, setLines] = useState<EditLine[]>(DEFAULT_LINES);
  const [taxRate, setTaxRate] = useState<TaxRate | null>(null);
  const [validUntil, setValidUntil] = useState(() => defaultValidUntil());
  const [urgencyNote, setUrgencyNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [failure, setFailure] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  /** E43: this editor sent the draft and got no usable answer: a newly published quote may be its own. */
  const [uncertainSend, setUncertainSend] = useState(false);
  /** ENT-13: grid the draft version `version` comes from (server-stated); dropped by any manual edit. */
  const [gridLink, setGridLink] = useState<{ source: GridSource; version: number } | null>(null);
  // Callbacks read the latest session without re-running the load effect on every render.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const seq = useRef(0);

  const applyEnvelope = (env: QuoteDraftEnvelope, resetLines: boolean) => {
    setEnvelope(env);
    if (!resetLines) return;
    setLines(env.draft ? fromLines(env.draft.lines) : DEFAULT_LINES);
    setTaxRate(env.draft && env.draft.tax_rate !== null ? parseTaxRateInput(String(env.draft.tax_rate)) : null);
    setTouched(false);
  };

  // Initial load (and reload after a publication, once the workspace has been re-read).
  useEffect(() => {
    const my = ++seq.current;
    setPhase("loading");
    setConflict(null);
    setFailure("");
    void sessionRef.current.loadQuoteDraft(interventionId).then((env) => {
      if (my !== seq.current) return;
      if (!env) {
        setPhase("unavailable");
        return;
      }
      applyEnvelope(env, true);
      setPhase("ready");
    });
    return () => {
      seq.current++;
    };
  }, [interventionId, reloadKey]);

  const parsed = toLines(lines);
  const errors = lines.map((l) => lineErrors(l, touched));
  const tooMany = lines.length > MAX_LINES;
  const saveValid = parsed !== null && !tooMany;
  // Même formule que la plateforme (affichage) ; TVA inconnue tant qu’aucun taux n’est choisi.
  const totals = quoteTotals(parsed ?? [], taxRate);
  const subtotal = totals.subtotal;
  const tax = totals.tax ?? 0;
  const validity = validateValidUntil(validUntil);
  const validityError = !validity.ok ? validity.message : validity.value === null ? VALIDITY_REQUIRED : "";
  const missing = [...publishBlockers(parsed, taxRate), ...(validityError ? ["une date de validité à venir"] : [])];
  const surcharged = lines.some((l) => isUrgencyLine(l.label));
  const publishable = saveValid && missing.length === 0;
  const draft = envelope?.draft ?? null;
  const dirty = draft ? !sameDraft(parsed, taxRate, draft.lines, draft.tax_rate) : true;
  // Grid-derived draft, untouched: « Enregistrer » would only re-save the same draft (disabled).
  const gridLinked = !!gridLink && !!envelope && envelope.version === gridLink.version && !dirty;
  const gridDropped = !!gridLink && !gridLinked;
  const sent = newestSent(session.data.quotes, interventionId);
  // A quote published outside this draft (other tab, direct send): the server would answer
  // 409 anyway; say it before the attempt and require a reload.
  const external =
    phase === "ready" && !!envelope && !conflict && (sent?.id ?? null) !== envelope.current_quote_id;
  const busy = session.busy || pending !== null;
  const locked = busy || !!conflict || external;

  const command = async (body: QuoteDraftCommand, kind: Exclude<Pending, null>) => {
    setPending(kind);
    setFailure("");
    try {
      return await sessionRef.current.quoteDraftCommand(interventionId, body);
    } finally {
      setPending(null);
    }
  };
  const save = async (base: QuoteDraftEnvelope | null = envelope, override?: Line[]) => {
    setTouched(true);
    const toSave = override ?? parsed;
    if (!base || !toSave || tooMany) return null;
    const result = await command(
      {
        action: "save",
        expected_version: base.version,
        assignment_token: base.assignment_token,
        base_quote_id: base.current_quote_id,
        lines: toSave,
        tax_rate: taxRate,
      },
      "save",
    );
    if (result.ok) {
      setEnvelope(result.envelope);
      setConflict(null);
      return result.envelope;
    }
    if (result.conflict) setConflict({ message: result.message });
    else setFailure(result.message);
    return null;
  };
  // p4.9: the validity belongs to the PUBLISHED quote (existing set_terms command): recorded right after.
  const recordValidity = async (quoteId: string | undefined): Promise<"saved" | "failed" | null> => {
    if (session.mode !== "live") return null;
    if (!quoteId || !validity.ok || validity.value === null) return "failed";
    try {
      const saved = await sessionRef.current.features.quoteDocuments.command({ action: "set_terms", quote_id: quoteId, valid_until: validity.value });
      return saved ? "saved" : "failed";
    } catch {
      return "failed";
    }
  };
  const addSurcharge = () => {
    const next = withUrgencyLine(lines);
    setUrgencyNote(next ? "" : "Renseignez d’abord les quantités et les prix des autres lignes.");
    if (next) setLines(next);
  };
  const send = async () => {
    setTouched(true);
    if (!envelope || !publishable) return;
    // The server publishes the stored draft: unsaved changes are saved first, explicitly.
    // Untouched template lines left at 0 € (« Déplacement », « Main-d’œuvre ») are not sent:
    // the client would read them as free work. A 0 € line typed on purpose is kept.
    const kept = parsed ? withoutUnusedDefaults(parsed) : null;
    const trimmed = !!parsed && !!kept && kept.length > 0 && kept.length !== parsed.length;
    let base = envelope;
    if (dirty || trimmed) {
      const saved = await save(envelope, trimmed ? kept! : undefined);
      if (!saved) return;
      if (trimmed) setLines(fromLines(kept!));
      base = saved;
    }
    const result = await command(
      { action: "send", expected_version: base.version, assignment_token: base.assignment_token },
      "send",
    );
    if (result.ok) {
      setUncertainSend(false);
      setEnvelope(result.envelope);
      setGridLink(null);
      setLines(DEFAULT_LINES);
      setTaxRate(null);
      setTouched(false);
      setConflict(null);
      onPublished(result.envelope.quote_id, await recordValidity(result.envelope.quote_id));
      setValidUntil(defaultValidUntil());
      // Re-read once the workspace has been refreshed: the new envelope then names the
      // published quote as current, so it is never reported as "another channel".
      setPhase("loading");
      setReloadKey((k) => k + 1);
      return;
    }
    if (result.conflict) setConflict({ message: result.message });
    else {
      setUncertainSend(true); // the server may have published it anyway
      setFailure(result.message);
    }
  };
  const discard = async () => {
    if (!envelope?.draft) return;
    const result = await command(
      {
        action: "discard",
        expected_version: envelope.version,
        assignment_token: envelope.assignment_token,
      },
      "discard",
    );
    if (result.ok) applyEnvelope(result.envelope, true);
    else if (result.conflict) setConflict({ message: result.message });
    else setFailure(result.message);
  };
  // Re-reads the envelope. Identical server draft: adopt it silently. Different: show both
  // versions and let the artisan choose. Never resolves a conflict on its own.
  const reload = async (reason?: string) => {
    const my = ++seq.current;
    setPending("reload");
    setFailure("");
    setUncertainSend(false);
    const env = await sessionRef.current.loadQuoteDraft(interventionId);
    if (my !== seq.current) return;
    setPending(null);
    if (!env) {
      setPhase("unavailable");
      return;
    }
    setPhase("ready");
    const typedIsDefault = sameDraft(parsed, taxRate, toLines(DEFAULT_LINES) ?? [], null);
    const same = env.draft
      ? sameDraft(parsed, taxRate, env.draft.lines, env.draft.tax_rate)
      : typedIsDefault;
    if (same) {
      applyEnvelope(env, true);
      setConflict(null);
      return;
    }
    setConflict({ message: conflict?.message ?? reason ?? "", server: env });
  };
  const takeServer = () => {
    if (!conflict?.server) return;
    applyEnvelope(conflict.server, true);
    setConflict(null);
  };
  const keepMine = async () => {
    if (!conflict?.server) return;
    const server = conflict.server;
    setEnvelope(server);
    setConflict(null);
    await save(server);
  };
  const update = (index: number, patch: Partial<EditLine>) =>
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));

  if (phase === "loading")
    return (
      <section className={`panel ${styles.editor}`} aria-labelledby="quote-draft-title">
        <h2 id="quote-draft-title" tabIndex={-1}>{replaces ? "Réviser le devis" : "Établir le devis"}</h2>
        <Loader label="Lecture du brouillon…" />
      </section>
    );

  if (phase === "unavailable")
    return (
      <div className={styles.fallback}>
        <Unavailable
          title="Brouillon de devis"
          state={session.capabilities.quoteDraft}
          blocker="quote-draft-route"
        >
          <p>Brouillon indisponible ; l’envoi direct reste possible.</p>
          {urgent && <p>{URGENCY_REMINDER}</p>}
          {replaces && (
            <p>
              Le devis envoyé {quoteRef(replaces.id)} ({money(replaces.total_cents)} TTC) sera
              remplacé par un envoi direct.
            </p>
          )}
          <button
            type="button"
            className="button outline"
            disabled={busy}
            onClick={() => void reload()}
          >
            {pending === "reload" ? "Nouvelle tentative…" : "Réessayer le brouillon"}
          </button>
        </Unavailable>
        <QuoteEditor
          busy={session.busy}
          demo={session.mode === "demo"}
          onSubmit={(values) =>
            void sessionRef.current
              .action(interventionId, "send_quote", values)
              .then((ok) => ok && onPublished(undefined, session.mode === "live" ? "failed" : null))
          }
        />
      </div>
    );

  const typedRows = lines.map((l) => ({
    label: l.label.trim() || "(sans libellé)",
    detail: `${l.quantity || "?"} × ${l.price || "?"} € HT`,
  }));
  const serverDraft = conflict?.server?.draft ?? null;
  const serverRows = (serverDraft?.lines ?? []).map((l) => ({
    label: l.label.trim() || "(sans libellé)",
    detail: `${l.quantity} × ${money(l.unit_price_cents)} HT`,
  }));
  const reloadButton = (
    <button type="button" className="button outline" disabled={busy} onClick={() => void reload()}>
      {pending === "reload" ? "Rechargement…" : "Recharger le brouillon"}
    </button>
  );
  let status: ReactNode;
  if (draft)
    status = (
      <>
        Brouillon enregistré le {dateTime(draft.updated_at)}
        {dirty ? " — modifications non enregistrées" : ""}
      </>
    );
  else status = "Brouillon non enregistré";

  return (
    <section
      className={`panel ${styles.editor}`}
      aria-labelledby="quote-draft-title"
      aria-busy={pending !== null || undefined}
    >
      <div className={styles.head}>
        <div>
          <h2 id="quote-draft-title" tabIndex={-1}>{replaces ? "Réviser le devis" : "Établir le devis"}</h2>
          <p className={styles.lead}>
            Enregistrez votre brouillon à tout moment : il reste privé tant que vous n’envoyez
            pas le devis au client.
          </p>
        </div>
        <p className={styles.saved} role="status">
          {status}
        </p>
      </div>
      {replaces && (
        <p className={styles.note}>
          <Icon name="info" size={16} />
          <span>
            Devis envoyé {quoteRef(replaces.id)} ({money(replaces.total_cents)} TTC) : sa
            publication le remplacera pour le client.
          </span>
        </p>
      )}

      {/* ENT-13: only the grid the organisation owner attached to THIS dossier is offered. */}
      {phase === "ready" && envelope && (
        <QuoteGridPicker
          interventionId={interventionId}
          artisanId={session.profileId}
          envelope={envelope}
          taxRate={taxRate}
          dirty={!!draft && dirty}
          disabled={locked}
          demo={session.mode === "demo"}
          onCurrent={(source) => setGridLink(source && envelope ? { source, version: envelope.version } : null)}
          onApplied={(env, source) => {
            applyEnvelope(env, true);
            setConflict(null);
            setGridLink({ source, version: env.version });
          }}
          onConflict={(message) => setConflict({ message })}
        />
      )}
      {gridLinked && gridLink && <p className={styles.note} data-quote-grid-linked="">{GRID_COPY.linked(gridLink.source)}</p>}
      {gridDropped && <p className={styles.note} role="status" data-quote-grid-dropped="">{GRID_COPY.unlinked}</p>}

      {conflict && (
        <div className={`alert warning ${styles.conflict}`} role="alert">
          <Icon name="warning" size={17} />
          <div className={styles.conflictBody}>
            <p>
              <strong>Brouillon modifié depuis votre dernière lecture.</strong>
              {conflict.message ? ` ${conflict.message}` : ""}
            </p>
            {!conflict.server ? (
              <>
                <p>Votre saisie est conservée. Rechargez le brouillon pour continuer.</p>
                <div className={styles.actions}>{reloadButton}</div>
              </>
            ) : (
              <>
                <p>
                  La version enregistrée diffère de votre saisie. Choisissez celle à conserver ;
                  rien n’est décidé automatiquement.
                </p>
                <div className={styles.compare}>
                  <div>
                    <h3>Votre saisie</h3>
                    <DraftSummary rows={typedRows} footer={taxLabel(taxRate)} />
                  </div>
                  <div>
                    <h3>Version enregistrée</h3>
                    {serverDraft ? (
                      <DraftSummary rows={serverRows} footer={taxLabel(serverDraft.tax_rate)} />
                    ) : (
                      <p className={styles.summaryEmpty}>
                        Aucun brouillon enregistré sur la plateforme
                        {conflict.server.current_quote_id
                          ? ` ; devis envoyé ${quoteRef(conflict.server.current_quote_id)}`
                          : ""}
                        .
                      </p>
                    )}
                  </div>
                </div>
                <div className={styles.actions}>
                  <button
                    type="button"
                    className="button outline"
                    disabled={busy}
                    onClick={takeServer}
                  >
                    Reprendre la version enregistrée
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    disabled={busy || !saveValid}
                    onClick={() => void keepMine()}
                  >
                    {pending === "save" ? "Enregistrement…" : "Conserver ma saisie"}
                  </button>
                </div>
                {!saveValid && (
                  <p>Corrigez les valeurs signalées ci-dessous pour conserver votre saisie.</p>
                )}
              </>
            )}
          </div>
        </div>
      )}
      {external && (
        <div className={`alert warning ${styles.conflict}`} role="alert">
          <Icon name="warning" size={17} />
          <div className={styles.conflictBody}>
            {uncertainSend ? (
              <p>
                <strong>Votre envoi a pu aboutir malgré l’absence de réponse :</strong> un nouveau devis
                est publié pour ce dossier. Rechargez le brouillon pour le vérifier ; votre saisie est conservée.
              </p>
            ) : (
              <p>
                <strong>Un devis a été publié par un autre canal.</strong> Rechargez le brouillon
                avant d’enregistrer ; votre saisie est conservée.
              </p>
            )}
            <div className={styles.actions}>{reloadButton}</div>
          </div>
        </div>
      )}
      {failure && (
        <div className={`alert error ${styles.failure}`} role="alert">
          <Icon name="warning" size={17} />
          <span>{failure}</span>
        </div>
      )}

      <div className={styles.linesCard}>
        <div className={styles.linesHead} aria-hidden="true">
          <span>Lignes du devis</span>
          <span>Prix HT</span>
        </div>
        <div className={styles.rows}>
        {lines.length === 0 && (
          <p className={styles.emptyLines}>Aucune ligne. Ajoutez une prestation pour commencer.</p>
        )}
        {lines.map((l, index) => {
          const e = errors[index] ?? {};
          const q = parseQuantity(l.quantity);
          const unit = parsePrice(l.price);
          const lineTotal = q !== null && unit !== null ? quoteLineTotalCents(q, unit) : null;
          return (
            <div className={styles.row} key={index}>
              <Field label={`Prestation ${index + 1}`} error={e.label}>
                <input
                  type="text"
                  maxLength={MAX_LABEL}
                  value={l.label}
                  placeholder="Libellé de la prestation"
                  onChange={(ev) => update(index, { label: ev.target.value })}
                />
              </Field>
              <Field label="Quantité" error={e.quantity}>
                <input
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max={MAX_QUANTITY}
                  step="1"
                  value={l.quantity}
                  onChange={(ev) => update(index, { quantity: ev.target.value })}
                />
              </Field>
              <Field label="Prix unitaire HT (€)" error={e.price}>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  max={MAX_PRICE_CENTS / 100}
                  step="0.01"
                  value={l.price}
                  onChange={(ev) => update(index, { price: ev.target.value })}
                />
              </Field>
              <span className={styles.lineTotal}>
                <span>Total HT de la ligne</span>
                <strong>{lineTotal === null ? "—" : money(lineTotal)}</strong>
              </span>
              <button
                type="button"
                className={`icon-button ${styles.remove}`}
                aria-label={`Supprimer la prestation ${index + 1}`}
                disabled={busy}
                onClick={() => setLines((prev) => prev.filter((_, j) => j !== index))}
              >
                <Icon name="close" size={17} />
              </button>
            </div>
          );
        })}
        </div>
      </div>
      <button
        type="button"
        className={`text-button ${styles.addLine}`}
        disabled={busy || lines.length >= MAX_LINES}
        onClick={() =>
          setLines((prev) => [...prev, { label: "", quantity: "1", price: "0" }])
        }
      >
        <Icon name="plus" size={17} />
        Ajouter une ligne
      </button>
      {lines.length >= MAX_LINES && (
        <p className={styles.hint}>{MAX_LINES} lignes maximum par devis.</p>
      )}
      {urgent && (
        <div className={styles.urgency} data-quote-urgency={surcharged ? "added" : "missing"}>
          <p>{URGENCY_REMINDER}</p>
          <button type="button" className="button outline" disabled={busy} onClick={addSurcharge}>
            {surcharged ? `Recalculer la majoration d’urgence (+${URGENCY_SURCHARGE_PERCENT} %)` : `Ajouter la majoration d’urgence (+${URGENCY_SURCHARGE_PERCENT} %)`}
          </button>
          {surcharged && <p>Recalculez-la si vous modifiez une autre ligne. Vous pouvez aussi la modifier ou la retirer.</p>}
          {urgencyNote && <p role="alert">{urgencyNote}</p>}
        </div>
      )}

      <div className={styles.tax}>
        <Field
          label="Taux de TVA (%)"
          hint={
            session.mode === "demo"
              ? "Taux de démonstration, sans validation fiscale."
              : TAX_RATE_HINT
          }
          error={touched && taxRate === null ? TAX_RATE_REQUIRED : undefined}
        >
          <select
            value={taxRate === null ? "" : String(taxRate)}
            onChange={(ev) => setTaxRate(parseTaxRateInput(ev.target.value))}
            data-tax-rate=""
          >
            <option value="">{TAX_RATE_PLACEHOLDER}</option>
            {TAX_RATE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Valable jusqu’au (inclus)"
          hint="Le client peut accepter le devis jusqu’à la fin de ce jour. Vous pouvez changer cette date."
          error={validityError || undefined}
        >
          <input type="date" value={validUntil} onChange={(ev) => setValidUntil(ev.target.value)} data-quote-valid-until="" />
        </Field>
      </div>

      <div className={styles.totals}>
        <div>
          <span>Sous-total HT</span>
          <strong>{parsed ? money(subtotal) : "—"}</strong>
        </div>
        <div>
          <span>{taxRate === null ? "TVA (taux à choisir)" : `TVA (${taxRateLabel(taxRate)})`}</span>
          <strong>{parsed && taxRate !== null ? money(tax) : "—"}</strong>
        </div>
        <div className={styles.total}>
          <span>Total TTC</span>
          <strong>{parsed && taxRate !== null ? money(subtotal + tax) : "—"}</strong>
        </div>
      </div>
      <small className={styles.estimate}>
        Estimation d’affichage ; montants recalculés par la plateforme à l’envoi.
      </small>

      <div className={styles.actions}>
        <button
          type="button"
          className="button outline"
          disabled={locked || !saveValid || gridLinked}
          onClick={() => void save()}
          data-quote-draft-save=""
        >
          {pending === "save" ? "Enregistrement…" : "Enregistrer le brouillon"}
        </button>
        {draft && (
          <ConfirmAction
            label="Abandonner le brouillon"
            message="Le brouillon privé sera effacé. Aucun devis déjà envoyé n’est modifié."
            confirmLabel={pending === "discard" ? "Abandon…" : "Abandonner"}
            danger
            busy={locked}
            onConfirm={discard}
          />
        )}
        <button
          type="button"
          className="button primary"
          disabled={locked || !publishable}
          onClick={() => void send()}
        >
          <Icon name="send" />
          {pending === "send" ? "Envoi au client…" : "Envoyer le devis au client"}
        </button>
      </div>
      {!publishable && !tooMany && (
        <p className={styles.hint}>Pour envoyer, il manque : {missing.join(", ")}.</p>
      )}
      {tooMany && <p className={styles.hint}>Réduisez à {MAX_LINES} lignes pour enregistrer.</p>}
      {publishable && dirty && (
        <p className={styles.hint}>
          L’envoi enregistre d’abord votre saisie, puis publie le devis au client.
        </p>
      )}
    </section>
  );
}
