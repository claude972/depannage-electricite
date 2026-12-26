// paiement.2 — the artisan can read whether the payout account is active.
import test from "node:test";
import assert from "node:assert/strict";
import { payoutAccountMessage, readPayoutAccount, recipientTransfersActive } from "../lib/features/payments/payout-account";
import { readPayoutStatusMessage, PAYOUT_STATUS_UNREAD } from "../components/app/payout-account-status";
import { fakeServerHelpers, loadModule, ApiError } from "./documents/harness";

const account = (status: string, id = "acct_QA") => ({ id, configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { status } } } } } });
const stripe = (value: unknown) => () => ({ v2: { core: { accounts: { retrieve: async () => { if (value instanceof Error) throw value; return value; } } } } });

test("paiement.2 : actif seulement si la capacité de transfert du destinataire est « active » sur ce compte", async () => {
  assert.equal(recipientTransfersActive(account("active"), "acct_QA"), true);
  assert.equal(recipientTransfersActive(account("pending"), "acct_QA"), false);
  assert.equal(recipientTransfersActive(account("active", "acct_OTHER"), "acct_QA"), false);
  assert.equal(recipientTransfersActive({ id: "acct_QA", configuration: null }, "acct_QA"), false);
  assert.deepEqual(await readPayoutAccount(null, stripe(Error("never called"))), { linked: false, transfers: null });
  assert.deepEqual(await readPayoutAccount("acct_QA", stripe(account("active"))), { linked: true, transfers: "active" });
  assert.deepEqual(await readPayoutAccount("acct_QA", stripe(account("restricted"))), { linked: true, transfers: "inactive" });
  assert.deepEqual(await readPayoutAccount("acct_QA", stripe(Error("provider down"))), { linked: true, transfers: "unknown" });
  // Clé absente : la fabrique elle-même échoue, l’état est « inconnu », pas une erreur.
  assert.deepEqual(await readPayoutAccount("acct_QA", () => { throw Error("no key"); }), { linked: true, transfers: "unknown" });
});

test("paiement.2 : chaque état a une phrase simple, sans identifiant", () => {
  assert.match(payoutAccountMessage({ linked: false, transfers: null }), /Aucun compte de versement/);
  assert.match(payoutAccountMessage({ linked: true, transfers: "active" }), /actif/);
  assert.match(payoutAccountMessage({ linked: true, transfers: "inactive" }), /Stripe attend encore des informations/);
  assert.match(payoutAccountMessage({ linked: true, transfers: "unknown" }), /n’a pas pu être lu/);
});

test("paiement.2 : GET /api/payments/connect répond à l’artisan pour son propre compte, sans identifiant Stripe", async () => {
  const route = (role: string, accountId: string | null, approved = true, enabled = true) => {
    const db = { from: () => ({ select: () => ({ eq: (_: string, id: string) => ({ single: async () => ({ data: id === "artisan-1" ? { role, artisan_approved: approved, stripe_account_id: accountId } : null, error: null }) }) }) }) };
    return loadModule("app/api/payments/connect/route.ts", {
      "@/lib/supabase/server": { ...fakeServerHelpers({ db }), authenticatedClient: async () => ({ db, user: { id: "artisan-1" } }), ApiError },
      "@/lib/supabase/stripe": { stripeClient: enabled ? stripe(account("pending")) as never : () => { throw new ApiError(503, "Indisponible"); }, appUrl: () => "https://app.example" },
      stripe: { default: { errors: { StripeError: class extends Error {} } } },
    }) as { GET(r: Request): Promise<Response> };
  };
  const disabled = await (await route("artisan", null, true, false).GET(new Request("https://app.example/api/payments/connect"))).json();
  assert.equal(disabled.enabled, false);
  assert.doesNotMatch(disabled.message, /compte de versement/);
  const ok = await route("artisan", "acct_QA").GET(new Request("https://app.example/api/payments/connect"));
  assert.equal(ok.status, 200); assert.equal(ok.headers.get("cache-control"), "private, no-store");
  const text = await ok.text(); assert.doesNotMatch(text, /acct_/);
  assert.deepEqual({ ...JSON.parse(text), message: undefined }, { linked: true, transfers: "inactive", message: undefined });
  assert.match(JSON.parse(text).message, /Stripe attend encore/);
  assert.deepEqual(JSON.parse(await (await route("artisan", null).GET(new Request("https://app.example/api/payments/connect"))).text()).linked, false);
  // Not approved yet: opening an account would be refused, so it is not suggested.
  assert.match((await (await route("artisan", null, false).GET(new Request("https://app.example/api/payments/connect"))).json()).message, /une fois votre candidature d’artisan validée/);
  assert.equal((await route("client", null).GET(new Request("https://app.example/api/payments/connect"))).status, 403);
});

test("paiement.2 : l’écran affiche la phrase du serveur, ou dit qu’il n’a pas pu lire", async () => {
  assert.equal(await readPayoutStatusMessage(async () => ({ message: "Compte de versement actif : vos clients peuvent vous régler." })), "Compte de versement actif : vos clients peuvent vous régler.");
  assert.equal(await readPayoutStatusMessage(async () => ({})), PAYOUT_STATUS_UNREAD);
  assert.equal(await readPayoutStatusMessage(async () => { throw Error("réseau"); }), PAYOUT_STATUS_UNREAD);
});
