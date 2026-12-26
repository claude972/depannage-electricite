"use client";
// The artisan reads, under « Configurer mes règlements », the state the server has just read at the
// payment provider. Nothing is deduced from a return link.
import { useEffect, useState } from "react";
import { api } from "./api";
import { Icon } from "./icons";

export const PAYOUT_STATUS_UNREAD = "L’état de votre compte de versement n’a pas pu être lu pour le moment. Réessayez plus tard.";
export const PAYOUT_STATUS_DEMO = "Démonstration : aucun compte de versement réel n’est créé ni lu.";
export async function readPayoutStatusMessage(read: (path: string) => Promise<unknown> = api): Promise<string> {
  try {
    const body = await read("/api/payments/connect") as { message?: unknown } | null;
    return typeof body?.message === "string" && body.message ? body.message : PAYOUT_STATUS_UNREAD;
  } catch {
    return PAYOUT_STATUS_UNREAD;
  }
}

export function PayoutAccountStatus({ demo, className }: { demo: boolean; className?: string }) {
  const [message, setMessage] = useState<string | null>(demo ? PAYOUT_STATUS_DEMO : null);
  useEffect(() => {
    if (demo) return;
    let alive = true;
    void readPayoutStatusMessage().then(text => { if (alive) setMessage(text); });
    return () => { alive = false; };
  }, [demo]);
  return <p className={className} role="status">{message ?? "Lecture de l’état de votre compte de versement…"}</p>;
}

/** paiement.2: said before the artisan takes a mission, only when the server has just read that the
 *  account does not exist or is incomplete. It never prevents anything; an unreadable state says nothing. */
export const PAYOUT_WARNING = {
  none: "Vous n’avez pas encore de compte de versement. Vous pouvez accepter des missions, mais vos clients ne pourront pas vous régler tant qu’il n’est pas configuré.",
  inactive: "Votre compte de versement est incomplet : Stripe attend des informations de votre part. Vos clients ne pourront pas vous régler tant qu’il n’est pas terminé.",
} as const;
export function payoutWarning(body: unknown): string | null {
  const state = body as { enabled?: unknown; linked?: unknown; transfers?: unknown } | null;
  if (state?.enabled === false) return null;
  if (state?.linked === false) return PAYOUT_WARNING.none;
  return state?.linked === true && state.transfers === "inactive" ? PAYOUT_WARNING.inactive : null;
}
export function PayoutWarning({ onOpen }: { onOpen: () => void }) {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void api<unknown>("/api/payments/connect").then((body) => { if (alive) setMessage(payoutWarning(body)); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  if (!message) return null;
  return (
    <div className="alert warning" role="status" data-payout-warning="">
      <Icon name="euro" />
      <span>{message}</span>
      <button type="button" className="text-button" onClick={onOpen}>Ouvrir mon profil</button>
    </div>
  );
}
