// Ne jamais déduire le succès d’un retour navigateur ou d’une simple soumission SEPA.
export type Attempt = {
  id: string;
  due_id: string;
  customer_id: string;
  mandate_id: string;
  method_id: string;
  amount_cents: number;
  live: boolean;
  intent_id: string | null;
};
type Charge = {
  paid: boolean;
  status: string;
  disputed: boolean;
  refunded: boolean;
  amount_refunded: number;
  payment_method_details?: { sepa_debit?: { mandate?: string | null } | null } | null;
};
type Intent = {
  id: string;
  amount: number;
  amount_received: number;
  currency: string;
  livemode: boolean;
  metadata: Record<string, string>;
  customer: unknown;
  payment_method: unknown;
  status: string;
  latest_charge: Charge | string | null;
};
export const reference = (v: unknown): string | null =>
  typeof v === "string" ? v : v && typeof v === "object" && "id" in v && typeof v.id === "string" ? v.id : null;
export function matchesIntent(pi: Intent, a: Attempt) {
  return (
    !!pi.id &&
    (!a.intent_id || a.intent_id === pi.id) &&
    pi.amount === a.amount_cents &&
    pi.currency === "eur" &&
    pi.livemode === a.live &&
    pi.metadata?.dd_attempt === a.id &&
    pi.metadata?.dd_due === a.due_id &&
    reference(pi.customer) === a.customer_id &&
    reference(pi.payment_method) === a.method_id
  );
}
export function debitStatus(pi: Intent) {
  const ch = pi.latest_charge;
  if (ch && typeof ch !== "string" && (ch.disputed || ch.refunded || ch.amount_refunded > 0)) return "disputed";
  if (pi.status === "canceled" || pi.status === "requires_payment_method") return "failed";
  if (
    pi.status === "succeeded" &&
    pi.amount_received === pi.amount &&
    ch &&
    typeof ch !== "string" &&
    ch.paid &&
    ch.status === "succeeded"
  )
    return "paid";
  return "processing";
}
