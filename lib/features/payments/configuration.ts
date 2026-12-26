type PaymentEnvironment = Record<string, string | undefined>;

export function stripePaymentMode(env: PaymentEnvironment): "test" | "live" | null {
  const key = env.STRIPE_SECRET_KEY ?? "";
  if (/^(sk|rk)_test_[A-Za-z0-9_]+$/.test(key)) return "test";
  if (/^(sk|rk)_live_[A-Za-z0-9_]+$/.test(key) && env.STRIPE_LIVE_PAYMENTS_ENABLED === "true") return "live";
  return null;
}

export function paymentOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const local = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    return !url.username && !url.password && (url.protocol === "https:" || local) ? url.origin : null;
  } catch {
    return null;
  }
}

export function transferCommissionConfigured(env: PaymentEnvironment): boolean {
  const fee = env.PLATFORM_FEE_BPS?.trim();
  const bps = Number(fee);
  return !!fee && Number.isInteger(bps) && bps >= 0 && bps < 10000;
}

export function guestSettlementConfigured(env: PaymentEnvironment): boolean {
  const mode = stripePaymentMode(env);
  return env.GUEST_SETTLEMENT_ENABLED === "true"
    && transferCommissionConfigured(env)
    && (mode === "test" || (mode === "live" && env.GUEST_SETTLEMENT_LIVE_ENABLED === "true"));
}

export type SetupCheck = { key: string; label: string; state: "ok" | "error" | "not_configured" | "unknown"; detail: string };
const SETUP = "Lancez serveur/stripe.sh sur le serveur.";

/** One line per payment setting, from the server configuration only (no provider call, no secret
 * returned). `recordedLive` is the mode recorded in the database by serveur/stripe.sh: null when it
 * was never recorded, undefined when it could not be read. */
export function stripeSetupChecks(env: PaymentEnvironment, recordedLive: boolean | null | undefined): SetupCheck[] {
  const key = env.STRIPE_SECRET_KEY ?? "", platform = env.STRIPE_WEBHOOK_SECRET ?? "", connect = env.STRIPE_CONNECT_WEBHOOK_SECRET ?? "";
  const secret = /^whsec_[A-Za-z0-9_]{8,255}$/;
  const keyLive = /^(sk|rk)_live_/.test(key) ? true : /^(sk|rk)_test_/.test(key) ? false : null;
  const fee = env.PLATFORM_FEE_BPS?.trim() ?? "", country = env.STRIPE_CONNECT_COUNTRY ?? "";
  const refunds = !!env.PLATFORM_REFUND_POLICY_VERSION && ["true", "false"].includes(env.PLATFORM_REFUND_REVERSE_TRANSFER ?? "") && ["true", "false"].includes(env.PLATFORM_REFUND_APPLICATION_FEE ?? "");
  return [
    !platform
      ? { key: "payment_webhook", label: "Confirmation des paiements par Stripe", state: "not_configured", detail: `Secret de signature absent : un paiement réglé ne serait jamais confirmé ici. ${SETUP}` }
      : !secret.test(platform)
        ? { key: "payment_webhook", label: "Confirmation des paiements par Stripe", state: "error", detail: `Le secret de signature n’a pas la forme attendue (whsec_…). ${SETUP}` }
        : { key: "payment_webhook", label: "Confirmation des paiements par Stripe", state: "ok", detail: "Secret de signature présent. La date de la dernière confirmation reçue est indiquée plus bas." },
    !connect
      ? { key: "payment_webhook_connect", label: "Événements des comptes d’artisans", state: "not_configured", detail: `Secret de signature absent : versements, commissions et litiges des artisans ne sont pas suivis. ${SETUP}` }
      : !secret.test(connect) || connect === platform
        ? { key: "payment_webhook_connect", label: "Événements des comptes d’artisans", state: "error", detail: `Ce secret doit avoir la forme whsec_… et être différent du premier. ${SETUP}` }
        : { key: "payment_webhook_connect", label: "Événements des comptes d’artisans", state: "ok", detail: "Secret de signature présent, distinct du premier." },
    !fee
      ? { key: "payment_fee", label: "Commission de la plateforme", state: "not_configured", detail: `Commission absente : aucun paiement en ligne ne peut être créé. ${SETUP}` }
      : !transferCommissionConfigured(env)
        ? { key: "payment_fee", label: "Commission de la plateforme", state: "error", detail: `La commission enregistrée n’est pas un nombre valable. ${SETUP}` }
        : { key: "payment_fee", label: "Commission de la plateforme", state: "ok", detail: `${(Number(fee) / 100).toLocaleString("fr-FR")} % de chaque paiement.` },
    !country
      ? { key: "payment_country", label: "Pays des comptes de versement", state: "not_configured", detail: `Pays absent : les artisans ne peuvent pas ouvrir leur compte de versement. ${SETUP}` }
      : !/^[A-Z]{2}$/.test(country)
        ? { key: "payment_country", label: "Pays des comptes de versement", state: "error", detail: `Le pays doit tenir en deux lettres majuscules. ${SETUP}` }
        : { key: "payment_country", label: "Pays des comptes de versement", state: "ok", detail: `Pays : ${country}.` },
    keyLive === null
      ? { key: "payment_mode", label: "Mode de paiement enregistré", state: "not_configured", detail: "Aucune clé de paiement utilisable sur ce serveur." }
      : recordedLive === undefined
        ? { key: "payment_mode", label: "Mode de paiement enregistré", state: "unknown", detail: "Le mode enregistré dans la base n’a pas pu être lu." }
        : recordedLive === null
          ? { key: "payment_mode", label: "Mode de paiement enregistré", state: "not_configured", detail: `Mode jamais enregistré : les cartes enregistrées ne sont pas proposées au paiement. ${SETUP}` }
          : recordedLive !== keyLive
            ? { key: "payment_mode", label: "Mode de paiement enregistré", state: "error", detail: `La clé est ${keyLive ? "réelle" : "de test"} mais la base est réglée en mode ${recordedLive ? "réel" : "test"} : les paiements sont refusés. ${SETUP}` }
            : { key: "payment_mode", label: "Mode de paiement enregistré", state: "ok", detail: keyLive ? "Mode réel, identique à la clé." : "Mode test, identique à la clé : aucun argent réel." },
    refunds
      ? { key: "payment_refunds", label: "Remboursements depuis l’application", state: "ok", detail: `Règle enregistrée (${env.PLATFORM_REFUND_REVERSE_TRANSFER === "true" ? "le versement de l’artisan est repris" : "le versement de l’artisan n’est pas repris"}${env.PLATFORM_REFUND_APPLICATION_FEE === "true" ? ", la commission est rendue" : ", la commission est gardée"}).` }
      : { key: "payment_refunds", label: "Remboursements depuis l’application", state: "not_configured", detail: `Règle non choisie : les remboursements se font dans Stripe. ${SETUP}` },
    guestSettlementConfigured(env)
      ? { key: "payment_card_hold", label: "Empreinte de carte", state: "ok", detail: "Ouverte aux clients." }
      : { key: "payment_card_hold", label: "Empreinte de carte", state: "not_configured", detail: "Fermée : aucun client ne peut réserver avec une empreinte. C’est le réglage voulu tant qu’elle n’est pas décidée." },
  ];
}

/** French reason for a failed provider read, without any provider text (it may quote identifiers). */
export function stripeReadFailure(error: unknown): string {
  const type = (error as { type?: unknown } | null)?.type;
  if (type === "StripeAuthenticationError") return "Stripe refuse la clé enregistrée. Lancez serveur/stripe.sh sur le serveur.";
  if (type === "StripePermissionError") return "La clé enregistrée n’a pas le droit de lire les paiements chez Stripe.";
  if (type === "StripeConnectionError") return "Stripe n’a pas répondu.";
  return "Stripe a refusé la lecture d’essai.";
}
