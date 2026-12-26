// State of an artisan payout account, read at the provider with the same rule as the Checkout:
// the recipient transfer capability must be "active". No identifier leaves this module.
export type PayoutTransfers = "active" | "inactive" | "unknown";
export type PayoutAccountState = { linked: boolean; transfers: PayoutTransfers | null };
type AccountReader = { v2: { core: { accounts: { retrieve(id: string, params: { include: ["configuration.recipient"] }): Promise<unknown> } } } };

export function recipientTransfersActive(account: unknown, accountId: string): boolean {
  const a = account as { id?: unknown; configuration?: { recipient?: { capabilities?: { stripe_balance?: { stripe_transfers?: { status?: unknown } } } } | null } | null } | null;
  return !!a && a.id === accountId && a.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status === "active";
}

/** `stripe` is a factory so that a missing provider key reads as « unknown », never as an error page. */
export async function readPayoutAccount(accountId: string | null, stripe: () => AccountReader): Promise<PayoutAccountState> {
  if (!accountId) return { linked: false, transfers: null };
  try {
    const remote = await stripe().v2.core.accounts.retrieve(accountId, { include: ["configuration.recipient"] });
    return { linked: true, transfers: recipientTransfersActive(remote, accountId) ? "active" : "inactive" };
  } catch {
    return { linked: true, transfers: "unknown" };
  }
}

/** What the artisan reads under « Configurer mes règlements ». */
export function payoutAccountMessage(state: PayoutAccountState, approved = true): string {
  if (!state.linked && !approved) return "Votre compte de versement s’ouvrira une fois votre candidature d’artisan validée.";
  if (!state.linked) return "Aucun compte de versement pour l’instant. Configurez vos règlements pour pouvoir être payé.";
  if (state.transfers === "active") return "Compte de versement actif : vos clients peuvent vous régler.";
  if (state.transfers === "inactive") return "Stripe attend encore des informations de votre part. Reprenez la configuration : tant qu’elle n’est pas terminée, vos clients ne peuvent pas vous régler.";
  return "L’état de votre compte de versement n’a pas pu être lu pour le moment. Réessayez plus tard.";
}
