// Partie « Stripe » de serveur/stripe.sh. Le script envoie ce fichier au conteneur du site
// (node -e), qui l'exécute avec la bibliothèque Stripe de l'application. La clé arrive par l'entrée
// standard, jamais par la ligne de commande ; rien de secret n'est écrit ailleurs que sur la sortie
// standard, lue par le script. STRIPE_REGLAGE_ACTION choisit l'action ; sans elle, rien ne s'exécute.

// Événements que l'application sait traiter (app/api/payments/webhook/route.ts).
export const EVENEMENTS_FINANCIERS = [
  "transfer.created", "transfer.updated", "transfer.reversed",
  "payout.created", "payout.updated", "payout.paid", "payout.failed", "payout.canceled", "payout.reconciliation_completed",
  "application_fee.created", "application_fee.refunded", "application_fee.refund.updated",
  "charge.dispute.created", "charge.dispute.updated", "charge.dispute.closed", "charge.dispute.funds_withdrawn", "charge.dispute.funds_reinstated",
];
export const EVENEMENTS_PLATEFORME = [
  "checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "checkout.session.expired",
  "refund.created", "refund.updated", "refund.failed",
  ...EVENEMENTS_FINANCIERS,
];
// La destination « comptes connectés » ne reçoit que les événements financiers des artisans.
export const EVENEMENTS_CONNECT = EVENEMENTS_FINANCIERS;

export const adresses = site => ({ plateforme: `${site}/api/payments/webhook`, connect: `${site}/api/payments/webhook?source=connect` });

export function messageStripe(erreur) {
  const type = erreur?.type ?? "";
  if (type === "StripeAuthenticationError") return "Stripe refuse cette clé. Vérifiez que vous avez copié la clé secrète en entier.";
  if (type === "StripePermissionError") return "Cette clé n’a pas les droits nécessaires chez Stripe.";
  if (type === "StripeConnectionError" || type === "StripeAPIError") return "Stripe ne répond pas pour le moment. Réessayez dans quelques minutes.";
  if (type === "StripeRateLimitError") return "Stripe demande d’attendre un instant. Réessayez dans une minute.";
  return `Stripe a refusé la demande (${String(erreur?.code ?? type ?? "inconnu").slice(0, 80)}).`;
}

/** Lecture réelle, celle que l'application fait pour un paiement. Le pays et Connect sont lus si la clé le permet. */
export async function verifier(stripe) {
  const liste = await stripe.checkout.sessions.list({ limit: 1 });
  if (!liste || !Array.isArray(liste.data)) throw Object.assign(Error("réponse inattendue"), { code: "reponse_inattendue" });
  let pays = "";
  try { const compte = await stripe.accounts.retrieveCurrent(); if (/^[A-Z]{2}$/.test(compte?.country ?? "")) pays = compte.country; } catch { /* clé restreinte : le pays sera demandé */ }
  let connect = "oui";
  try { await stripe.v2.core.accounts.list({ limit: 1 }); } catch (erreur) { connect = erreur?.type === "StripePermissionError" ? "inconnu" : "non"; }
  return { pays, connect };
}

const identiques = (a, b) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

/** Crée (ou garde) une destination. Le secret n'est donné par Stripe qu'à la création. */
export async function destination(stripe, existantes, { url, evenements, connect, garder, version }) {
  const memes = existantes.filter(e => e.url === url);
  const bonne = memes.find(e => e.status === "enabled" && e.api_version === version && identiques(e.enabled_events ?? [], evenements));
  if (garder && bonne && memes.length === 1) return { secret: null, creee: false };
  // Une destination de ce site dont le secret n'est pas connu ici ne sert à rien : elle est remplacée.
  for (const ancienne of memes) await stripe.webhookEndpoints.del(ancienne.id);
  const creee = await stripe.webhookEndpoints.create({
    url, enabled_events: evenements, api_version: version, description: "DomDépannage",
    ...(connect ? { connect: true } : {}),
  });
  if (!/^whsec_[A-Za-z0-9_]{8,255}$/.test(creee?.secret ?? "")) throw Object.assign(Error("secret absent"), { code: "secret_absent" });
  return { secret: creee.secret, creee: true };
}

export async function destinations(stripe, site, garder, version) {
  if (!/^https:\/\/[A-Za-z0-9.-]+$/.test(site)) throw Object.assign(Error("adresse du site invalide"), { code: "site_invalide" });
  const existantes = [];
  for await (const e of stripe.webhookEndpoints.list({ limit: 100 })) { existantes.push(e); if (existantes.length >= 500) break; }
  const a = adresses(site);
  const plateforme = await destination(stripe, existantes, { url: a.plateforme, evenements: EVENEMENTS_PLATEFORME, connect: false, garder: garder.plateforme, version });
  const connect = await destination(stripe, existantes, { url: a.connect, evenements: EVENEMENTS_CONNECT, connect: true, garder: garder.connect, version });
  return { plateforme, connect };
}

async function principal() {
  const [cle = "", site = "", garderPlateforme = "", garderConnect = ""] = (await new Response(process.stdin).text()).split("\n");
  if (!/^(sk|rk)_(test|live)_[A-Za-z0-9_]{8,255}$/.test(cle)) { console.error("La clé reçue n’est pas une clé secrète Stripe."); process.exit(1); }
  const { default: Stripe } = await import("stripe");
  const stripe = new Stripe(cle, { maxNetworkRetries: 1, timeout: 15000 });
  const action = process.env.STRIPE_REGLAGE_ACTION;
  try {
    if (action === "verifier") {
      const r = await verifier(stripe);
      console.log(`PAYS=${r.pays}\nCONNECT=${r.connect}`);
    } else if (action === "destinations") {
      try {
        const r = await destinations(stripe, site, { plateforme: garderPlateforme === "oui", connect: garderConnect === "oui" }, Stripe.API_VERSION);
        console.log(`PLATEFORME=${r.plateforme.secret ?? "garde"}\nCONNECT=${r.connect.secret ?? "garde"}`);
      } catch (erreur) {
        // Clé restreinte sans droit sur les destinations : le script demandera les deux secrets.
        if (erreur?.type !== "StripePermissionError") throw erreur;
        console.log("MANUEL=oui");
      }
    } else { console.error("Action inconnue."); process.exit(1); }
  } catch (erreur) { console.error(messageStripe(erreur)); process.exit(1); }
}
if (process.env.STRIPE_REGLAGE_ACTION) void principal();
