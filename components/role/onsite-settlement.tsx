"use client";
import { canDeclareCash, cashDeclared, cashFee, feeNotice } from "../../shared/artisan-dues-ui";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { PaymentLinkPanel, type PaymentLinkApi } from "./payment-link";
import { money } from "../app/format";
import styles from "./onsite-settlement.module.css";

export const ONSITE_PATH = "/api/bookings/settlement/onsite";
export const ONSITE_TIMEOUT_MS = 15_000;

export type OnsiteDue = { method: "on_site"; status: "due_on_site"; amount_cents: number | null; currency: "eur"; can_declare: boolean; available: boolean };
export type OnsiteDeclared = { method: "on_site_declared"; status: "declared_received"; amount_cents: number; currency: "eur"; can_declare: false; available: false };
export type OnsiteSettlementState = OnsiteDue | OnsiteDeclared;
export type OnsiteReply = { status: number; body: unknown };
export type OnsiteApi = {
  get(interventionId: string): Promise<OnsiteReply>;
  declare?(interventionId:string):Promise<OnsiteReply>;
};
export type OnsiteContext = { generation(): number; userId(): string | null };
export type Viewer = "client" | "artisan";

/** Strict parse of the frozen DTO; anything else is null (never « settled »). Extra keys dropped. */
export function parseOnsiteSettlement(raw: unknown): OnsiteSettlementState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  const amount = v.amount_cents;
  // A positive safe integer, or null only while due (the amount may not be known yet).
  if (!(amount === null || (Number.isSafeInteger(amount) && (amount as number) > 0))) return null;
  if (v.currency !== "eur" || typeof v.can_declare !== "boolean" || typeof v.available !== "boolean") return null;
  const amount_cents = amount as number | null;
  if (v.method === "on_site" && v.status === "due_on_site")
    return { method: "on_site", status: "due_on_site", amount_cents, currency: "eur", can_declare: v.can_declare, available: v.available };
  if (v.method === "on_site_declared" && v.status === "declared_received" && amount_cents !== null && v.can_declare === false && v.available === false)
    return { method: "on_site_declared", status: "declared_received", amount_cents, currency: "eur", can_declare: false, available: false };
  return null;
}

export const ONSITE_COPY = {
  loading: "Chargement du paiement après intervention…",
  loadError: "Le paiement après intervention n’a pas pu être vérifié pour le moment.",
  clientDue: (cents: number | null) =>
    cents === null
      ? "Montant à confirmer par le devis accepté."
      : `Total accepté, avenants compris : ${money(cents)}.`,
  artisanDue: (cents: number | null) =>
    cents === null
      ? "Le client règle sur la plateforme après l’intervention — montant à confirmer par le devis accepté."
      : `Le client règle sur la plateforme après l’intervention (${money(cents)}).`,
  artisanHow: "La déclaration d’espèces est indisponible pour ce dossier. Ne demandez pas de second règlement.",
  declared: (cents: number | null) =>
    cents === null
      ? "Déclaration de l’artisan : règlement déclaré reçu sur place. Ce n’est pas un paiement bancaire."
      : `Déclaration de l’artisan : ${money(cents)} déclarés reçus sur place. Ce n’est pas un paiement bancaire.`,
} as const;

// ---- Network (same-origin, credentials same-origin, no-store, 15 s timeout) -----------------
async function call(url: string, init: RequestInit, timeoutMs: number): Promise<OnsiteReply> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, credentials: "same-origin", cache: "no-store", signal: ctrl.signal });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, body };
  } catch {
    return { status: 0, body: null }; // network failure or timeout: retryable, never a success
  } finally {
    clearTimeout(timer);
  }
}
export function createOnsiteApi(timeoutMs = ONSITE_TIMEOUT_MS): OnsiteApi {
  return {
    declare: (id) => call(ONSITE_PATH, {method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({intervention_id:id})}, timeoutMs),
    get: (id) => call(`${ONSITE_PATH}?intervention_id=${encodeURIComponent(id)}`, { method: "GET", headers: { accept: "application/json" } }, timeoutMs),
  };
}
const DEFAULT_API = createOnsiteApi();
/** Test default only: one fixed generation and identity. The lead passes the session's own. */
export const DEFAULT_ONSITE_CONTEXT: OnsiteContext = { generation: () => 0, userId: () => "current" };

// ---- Load ------------------------------------------------------------------------------------
export type LoadOutcome = { kind: "ready"; settlement: OnsiteSettlementState } | { kind: "hidden" } | { kind: "error" };
export async function loadOnsite(api: OnsiteApi, interventionId: string): Promise<LoadOutcome> {
  let r: OnsiteReply;
  try {
    r = await api.get(interventionId);
  } catch {
    return { kind: "error" };
  }
  if (r.status === 404 || r.status === 401 || r.status === 403) return { kind: "hidden" };
  if (r.status !== 200) return { kind: "error" };
  const settlement = parseOnsiteSettlement(r.body);
  return settlement ? { kind: "ready", settlement } : { kind: "error" };
}

// ---- Component ---------------------------------------------------------------------------------
export type OnsiteLoad = { phase: "loading" } | { phase: "hidden" } | { phase: "error" } | { phase: "ready"; settlement: OnsiteSettlementState };

export function OnsiteSettlement({
  interventionId,
  viewer,
  api = DEFAULT_API,
  context = DEFAULT_ONSITE_CONTEXT,
  onSettled,
  onPay,
  busy,
  linkApi,
}: {
  interventionId: string;
  viewer: Viewer;
  api?: OnsiteApi;
  context?: OnsiteContext;
  onSettled?: () => void;
  /** Client only: explicit platform Checkout of the accepted quote (parent: session.checkout). */
  onPay?: () => void;
  busy?: boolean;
  linkApi?: PaymentLinkApi;
}) {
  const [load, setLoad] = useState<OnsiteLoad>({ phase: "loading" });
  const mounted = useRef(true);
  const seq = useRef(0);
  const settled = useRef(false); // onSettled already fired for this mount
  const settledCb = useRef(onSettled);
  settledCb.current = onSettled;

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    const generation = context.generation();
    const me = context.userId();
    setLoad({ phase: "loading" });
    const out = await loadOnsite(api, interventionId);
    // Stale reply (unmounted, newer load, or generation / UID changed): nothing is applied.
    if (!mounted.current || seq.current !== mine) return;
    if (context.generation() !== generation || context.userId() !== me) return;
    setLoad(out.kind === "ready" ? { phase: "ready", settlement: out.settlement } : { phase: out.kind });
    if (out.kind === "ready" && out.settlement.status === "declared_received" && !settled.current) {
      settled.current = true;
      settledCb.current?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, interventionId]);

  useEffect(() => {
    mounted.current = true;
    void reload();
    return () => {
      mounted.current = false;
      seq.current += 1;
    };
  }, [reload]);

  const lock=useRef(false);
  async function declareCash(amount:number) {
    if (!api.declare || lock.current) return false;
    const generation=context.generation(), actor=context.userId(), revision=seq.current;
    lock.current=true;
    try {
      const result=await api.declare(interventionId);
      if (!mounted.current || revision!==seq.current || context.generation()!==generation || context.userId()!==actor) return false;
      const receipt=cashDeclared.safeParse(result.body);
      if (result.status!==200 || !receipt.success || receipt.data.amount_cents!==amount) throw Error();
      setLoad({phase:"ready",settlement:receipt.data});
      settled.current=true; settledCb.current?.();
      return true;
    } catch {return false;}
    finally {lock.current=false;}
  }
  return (
    <OnsiteView
      onDeclare={viewer==="artisan" && api.declare?declareCash:undefined}
      load={load}
      viewer={viewer}
      onReload={() => void reload()}
      payment={(due) => (
        <PaymentLinkPanel interventionId={interventionId} viewer={viewer} amountCents={due.amount_cents} onPay={viewer === "client" ? onPay : undefined} busy={busy} api={linkApi} />
      )}
    />
  );
}

export function OnsiteView({ load, viewer, onReload, payment, onDeclare }: { onDeclare?:(amount:number)=>Promise<boolean>;load: OnsiteLoad; viewer: Viewer; onReload(): void; payment?: (due: OnsiteDue) => ReactNode }) {
  if (load.phase === "hidden") return null;
  if (load.phase === "loading")
    return (
      <section className={styles.root} data-onsite-settlement="loading" aria-busy="true">
        <p className={styles.muted} role="status">
          {ONSITE_COPY.loading}
        </p>
      </section>
    );
  if (load.phase === "error")
    return (
      <section className={styles.root} data-onsite-settlement="error">
        <p className={styles.error} role="alert">
          {ONSITE_COPY.loadError}
        </p>
        <div className={styles.actions}>
          <button type="button" className="button outline" onClick={onReload} data-onsite-reload="">
            Réessayer
          </button>
        </div>
      </section>
    );
  const s = load.settlement;
  if (s.status === "declared_received")
    return (
      <section className={styles.root} data-onsite-settlement="declared_received">
        <p className={styles.declared} role="status">
          {ONSITE_COPY.declared(s.amount_cents)}
        </p>
      </section>
    );
  if(viewer==="artisan" && onDeclare && canDeclareCash(s) && s.amount_cents!==null)
    return <CashDeclaration amount={s.amount_cents} onDeclare={onDeclare} onReload={onReload}/>;
  if(viewer==="artisan" && onDeclare) return null;
  return (
    <section className={styles.root} data-onsite-settlement="due_on_site">
      <p className={styles.text}>{viewer === "client" ? ONSITE_COPY.clientDue(s.amount_cents) : ONSITE_COPY.artisanDue(s.amount_cents)}</p>
      {/* The client's own instruction depends on what the server offers now: the payment panel says it. */}
      {viewer === "artisan" && <p className={styles.muted}>{ONSITE_COPY.artisanHow}</p>}
      {viewer==="client" && <p>Vous pouvez régler par carte sur la plateforme si elle est disponible. Pour un règlement en espèces, vérifiez d’abord que l’artisan peut le déclarer dans ce dossier. Confirmez ensuite le montant ici. Ne payez qu’une fois.</p>}
      {payment?.(s)}
    </section>
  );
}

function CashDeclaration({amount,onDeclare,onReload}:{amount:number;onDeclare:(amount:number)=>Promise<boolean>;onReload:()=>void}) {
  const [phase,setPhase]=useState<"idle"|"confirm"|"busy"|"unknown">("idle");
  return <section className={styles.root} data-onsite-declare="">
    <h3>Règlement en espèces</h3>
    <p>Total accepté, avenants compris <strong>{money(amount)}</strong></p>
    <p>{feeNotice()}</p>
    <p>Commission estimée <strong>{money(cashFee(amount))}</strong></p>
    {phase==="idle"?<button type="button" className="button outline" onClick={()=>setPhase("confirm")}>Déclarer les espèces reçues</button>
    :phase==="unknown"?<><p role="alert">La déclaration n’a pas pu être vérifiée. Rechargez avant toute nouvelle tentative.</p><button className="button outline" type="button" onClick={onReload}>Recharger</button></>
    :<><p>Le client pourra confirmer ou contester cette déclaration. Vérifiez que vous avez reçu la totalité de la somme.</p>
      <div className={styles.actions}>
        <button type="button" className="button primary" disabled={phase==="busy"} onClick={()=>{setPhase("busy");void onDeclare(amount).then(ok=>{if(!ok)setPhase("unknown");});}}>Je confirme avoir reçu {money(amount)} en espèces</button>
        <button type="button" className="button outline" disabled={phase==="busy"} onClick={()=>setPhase("idle")}>Revenir</button>
      </div></>}
  </section>;
}
