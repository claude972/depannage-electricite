import Stripe from "stripe";
import {
  authenticatedClient,
  adminClient,
  apiError,
  assertOrigin,
  ApiError,
  dbError,
} from "@/lib/supabase/server";
import { stripeClient, appUrl } from "@/lib/supabase/stripe";
import { payoutAccountMessage, readPayoutAccount } from "@/lib/features/payments/payout-account";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const privateHeaders = { "Cache-Control": "private, no-store" };
/** State of the signed-in artisan's own payout account. Read at the provider on each call;
 *  no provider identifier is returned. */
export async function GET(request: Request) {
  try {
    const { db, user } = await authenticatedClient(request);
    const profile = await db.from("profiles").select("role,artisan_approved,stripe_account_id").eq("id", user.id).single();
    dbError(profile.error);
    if (profile.data?.role !== "artisan") throw new ApiError(403, "Le compte de versement concerne les comptes artisans.");
    // Check platform availability even when this artisan has no linked account yet.
    let stripe: Stripe;
    try {
      stripe = stripeClient();
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 503) throw error;
      return Response.json({
        enabled: false, linked: Boolean(profile.data.stripe_account_id), transfers: null,
        message: "Les règlements en ligne ne sont pas encore ouverts sur la plateforme.",
      }, { headers: privateHeaders });
    }
    const state = await readPayoutAccount(profile.data.stripe_account_id ?? null, () => stripe);
    return Response.json({ ...state, message: payoutAccountMessage(state, profile.data.artisan_approved === true) }, { headers: privateHeaders });
  } catch (error) {
    const response = apiError(error);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
}
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const { db, user } = await authenticatedClient(request);
    const profile = await db
      .from("profiles")
      .select("role,full_name,artisan_approved,stripe_account_id")
      .eq("id", user.id)
      .single();
    dbError(profile.error);
    if (profile.data?.role !== "artisan" || !profile.data.artisan_approved)
      throw new ApiError(
        403,
        "Votre candidature artisan doit être validée avant le règlement Stripe.",
      );
    const stripe = stripeClient();
    const base = appUrl();
    let accountId: string | null = profile.data.stripe_account_id;
    const admin = adminClient();
    if (!accountId) {
      const country = process.env.STRIPE_CONNECT_COUNTRY;
      if (!country || !/^[A-Z]{2}$/.test(country))
        throw new ApiError(
          503,
          "Le pays juridique des comptes artisans doit être configuré.",
        );
      // Current Accounts v2 pattern, verified against installed Stripe 23.1.0 types and official marketplace guide.
      const account = await stripe.v2.core.accounts.create(
        {
          contact_email: user.email,
          display_name: profile.data.full_name,
          dashboard: "express",
          identity: { country },
          defaults: {
            responsibilities: {
              fees_collector: "application",
              losses_collector: "application",
            },
          },
          configuration: {
            recipient: {
              capabilities: {
                stripe_balance: { stripe_transfers: { requested: true } },
              },
            },
          },
          metadata: { artisan_id: user.id },
        },
        { idempotencyKey: `artisan-connect-${user.id}` },
      );
      accountId = account.id;
      const save = await admin
        .from("profiles")
        .update({ stripe_account_id: accountId })
        .eq("id", user.id);
      dbError(save.error);
    }
    const link = await stripe.v2.core.accountLinks.create({
      account: accountId,
      use_case: {
        type: "account_onboarding",
        account_onboarding: {
          refresh_url: `${base}/?connect=refresh`,
          return_url: `${base}/?connect=returned`,
        },
      },
    });
    return Response.json({ url: link.url });
  } catch (error) {
    if (error instanceof Stripe.errors.StripeError && (
      error.code === "non_connect_platform_accounts_v2_access_blocked" ||
      error.code === "account_creation_losses_collector_unavailable"
    )) {
      console.warn("Stripe Connect platform configuration prevents onboarding", { code: error.code });
      return apiError(new ApiError(
        503,
        "Le règlement artisan est temporairement indisponible. Contactez l’administrateur de la plateforme pour terminer la configuration de Stripe Connect.",
      ));
    }
    return apiError(error);
  }
}
