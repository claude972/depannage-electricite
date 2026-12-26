"use client";
// FIN-04 — confirmed refunds of a settled dossier, shown to the client, the organisation and the
// assigned artisan. One read of GET /api/payments/status (`refunds`, optional). Only refunds the
// payment provider confirmed are stated; a request under review is never announced as a refund.
import { useEffect, useRef, useState } from "react";
import { MARTINIQUE_TIME_ZONE } from "../../../shared/martinique-time";
import type { PaymentStatusReport } from "../../app/types";

export type RefundSummary = { count: number; cents: number; lastSettledAt: string | null };

/** Pure: strict reading of the optional server field; anything incoherent shows nothing. */
export function refundSummary(report: PaymentStatusReport | null | undefined): RefundSummary | null {
  const r = report?.refunds, total = report?.payment?.total_cents;
  if (!r || report?.payment?.status !== "paid" || typeof total !== "number") return null;
  if (!Number.isSafeInteger(r.count) || !Number.isSafeInteger(r.cents) || r.count < 1 || r.cents < 1 || r.cents > total) return null;
  const last = typeof r.last_settled_at === "string" && Number.isFinite(Date.parse(r.last_settled_at)) ? r.last_settled_at : null;
  return { count: r.count, cents: r.cents, lastSettledAt: last };
}

const euros = (cents: number) => (cents / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
const day = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { timeZone: MARTINIQUE_TIME_ZONE, day: "numeric", month: "long", year: "numeric" });

export function refundSentence(summary: RefundSummary, viewer: "payer" | "artisan"): string {
  const what = summary.count > 1 ? `${summary.count} remboursements confirmés pour un total de ${euros(summary.cents)}` : `Remboursement de ${euros(summary.cents)} confirmé`;
  const when = summary.lastSettledAt ? ` (${summary.count > 1 ? "dernier " : ""}le ${day(summary.lastSettledAt)})` : "";
  return viewer === "payer"
    ? `${what}${when} par le prestataire de paiement, sur le moyen de paiement utilisé pour ce règlement. Le délai d’apparition sur le relevé dépend de la banque.`
    : `${what}${when} au client sur ce règlement. Votre part nette et la commission sont ajustées par le prestataire de paiement selon les règles de remboursement de la plateforme ; le détail figure sur votre compte de règlement Stripe.`;
}

/** Pure: what the requester is told of a dispute; a refund is only ever announced once confirmed. */
export function disputeSentence(report: PaymentStatusReport | null | undefined): string | null {
  const d = report?.requester_dispute;
  if (!d || d.state === "none") return null;
  const what = d.by_requester ? "Votre réclamation" : "Une réclamation";
  if (d.state === "open") return `${what} sur ce règlement est enregistrée. La plateforme va l’examiner.`;
  if (d.state === "under_review") return `${what} sur ce règlement est en cours d’examen par la plateforme.`;
  if (d.no_refund) return `${what} sur ce règlement a été examinée : aucun remboursement n’a été décidé.`;
  return `${what} sur ce règlement a été ${d.state === "resolved" ? "examinée" : "close"}. Si un remboursement est versé, il s’affichera ici une fois confirmé.`;
}

export function RefundNotice({ quoteId, viewer, identity, refreshedAt, load, className }: {
  quoteId: string | null;
  viewer: "payer" | "artisan";
  /** Account + session generation: a previous account's answer is never shown. */
  identity: string;
  refreshedAt?: unknown;
  load: (quoteId: string) => Promise<PaymentStatusReport | null>;
  className?: string;
}) {
  const [state, setState] = useState<{ key: string; value: RefundSummary | null; dispute: string | null } | null>(null);
  const key = quoteId ? `${identity}|${quoteId}` : "";
  const loader = useRef(load);
  loader.current = load;
  useEffect(() => {
    setState(null);
    if (!key || !quoteId) return;
    let active = true;
    void loader.current(quoteId).then((report) => { if (active) setState({ key, value: refundSummary(report), dispute: viewer === "payer" ? disputeSentence(report) : null }); }).catch(() => undefined);
    return () => { active = false; };
  }, [key, quoteId, refreshedAt, viewer]);
  const shown = state && state.key === key ? state : null;
  const summary = shown?.value ?? null;
  return (
    <>
      {shown?.dispute && <p className={className} role="status" data-requester-dispute="">{shown.dispute}</p>}
      {summary && (
        <p className={className} role="status" data-confirmed-refund={summary.cents}>
          {refundSentence(summary, viewer)}
        </p>
      )}
    </>
  );
}
