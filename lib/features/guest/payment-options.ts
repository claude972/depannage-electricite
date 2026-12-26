import { checkoutConfigurationAvailable } from "../payments/checkout";
import { guestSettlementConfigured, paymentOrigin } from "../payments/configuration";
import { testSmsRecipients } from "./test-sms-recipients";

/** Configuration is a capability hint, never evidence of a card authorization or SMS delivery. */
export function cardHoldConfigured(env: Record<string, string | undefined>): boolean {
  return guestSettlementConfigured(env) && paymentOrigin(env.NEXT_PUBLIC_APP_URL) !== null;
}

export async function bookingOptions(
  env: Record<string, string | undefined>,
  fetcher: typeof fetch = fetch,
) {
  // `phone_auth` is read by the native builds already delivered, whose parser requires the key.
  // The website ignores it: it has no SMS code (see native-phone-auth.ts).
  const recipients = testSmsRecipients(env);
  let phoneAvailable: boolean | null = recipients?.length === 0 ? false : null;
  if (phoneAvailable === null && env.NEXT_PUBLIC_SUPABASE_URL && env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
    try {
      const response = await fetcher(new URL("/auth/v1/settings", env.NEXT_PUBLIC_SUPABASE_URL), {
        headers: { apikey: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY },
        redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000),
      });
      if (response.status === 200) {
        const data: unknown = await response.json();
        if (data && typeof data === "object" && "external" in data) {
          const external = data.external;
          if (external && typeof external === "object" && "phone" in external && typeof external.phone === "boolean")
            phoneAvailable = external.phone;
        }
      }
    } catch { /* An unavailable provider is unknown, never a working SMS channel. */ }
  }
  const card = cardHoldConfigured(env);
  return {
    payment_methods: [
      { id: "on_site", available: true, label: "Après intervention — carte sur la plateforme ou espèces", description: "Réglez par carte via votre suivi, un lien sécurisé ou un QR code. Si vous choisissez les espèces, confirmez dans le dossier le montant remis à l’artisan." },
      { id: "card_hold", available: card, label: "Empreinte de carte", description: "Préautorisation bancaire, sans débit à la réservation.",
        ...(!card ? { reason: "L’empreinte bancaire n’est pas encore configurée. Vous pouvez choisir de payer sur la plateforme après l’intervention." } : {}) },
    ],
    phone_auth: { available: phoneAvailable,
      ...(phoneAvailable !== true ? { reason: phoneAvailable === false
        ? "La vérification par SMS n’est pas encore activée. Vous pouvez préparer votre demande ; rien n’est encore envoyé."
        : "La disponibilité du service SMS n’a pas pu être vérifiée. Réessayez." } : {}) },
    test_checkout_available: /^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY ?? "") && checkoutConfigurationAvailable(env),
    // Store builds only: real payments need a live key AND the explicit activation flag.
    live_checkout_available: /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY ?? "") && env.STRIPE_LIVE_PAYMENTS_ENABLED === "true" && checkoutConfigurationAvailable(env),
    currency: "eur",
  };
}
