"use client";
// The artisan reads, under « Configurer mes règlements », the state the server has just read at the
// payment provider. Nothing is deduced from a return link.
import { useEffect, useState } from "react";
import { api } from "./api";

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
