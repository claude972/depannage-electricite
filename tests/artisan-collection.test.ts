import { test } from "node:test";
import assert from "node:assert/strict";
import { loadModule, fakeServerHelpers } from "./documents/harness";

function fixture() {
  const env = {
    STRIPE_SECRET_KEY: "sk_test_example",
    STRIPE_WEBHOOK_SECRET: "whsec_FAKE",
    PLATFORM_FEE_BPS: "1500",
    ARTISAN_SEPA_FEE_CENTS: "25",
  };
  const due: any = {
    id: "due",
    artisan_id: "a",
    payment_id: "p",
    kind: "cash_commission",
    live: false,
    amount_cents: 3000,
    sepa_fee_cents: 25,
    status: "due",
  };
  const mandate: any = {
    id: "m",
    live: false,
    artisan_id: "a",
    accepted_at: "2026",
    inactive_at: null,
    customer_id: "cus_x",
    method_id: "pm_x",
    mandate_id: "mandate_x",
    session_id: "cs_x",
    sepa_fee_cents: 25,
  };
  const attempt: any = {
    id: "try",
    due_id: "due",
    intent_id: null,
    authorization_id: "m",
    live: false,
    customer_id: "cus_x",
    method_id: "pm_x",
    mandate_id: "mandate_x",
    amount_cents: 3025,
    sepa_fee_cents: 25,
    status: "processing",
  };
  const pi: any = {
    id: "pi_x",
    livemode: false,
    customer: "cus_x",
    payment_method: "pm_x",
    amount: 3025,
    currency: "eur",
    metadata: { dd_attempt: "try", dd_due: "due" },
    status: "requires_confirmation",
  };
  const stats = { creates: 0, confirms: 0, cancels: 0, timeout: false, active: true, allow: true };
  const rows: any = { artisan_dues: due, artisan_debit_attempts: attempt, artisan_mandates: mandate };
  const db = {
    from(name: string) {
      let row = rows[name],
        patch: any;
      const q: any = {
        select: () => q,
        update: (value: any) => {
          patch = value;
          return q;
        },
        eq: (k: string, v: any) => {
          if (row?.[k] !== v) row = null;
          return q;
        },
        is: (k: string, v: any) => q.eq(k, v),
        not: () => q,
        maybeSingle: async () => {
          if (row && patch) Object.assign(row, patch);
          return { data: row ? { ...row } : null };
        },
        then: (resolve: any) => q.maybeSingle().then(resolve),
      };
      return q;
    },
    rpc: async (name: string, args: any) => {
      if (name === "fail_unbound_artisan_debit") {
        assert.equal(args.p_attempt, attempt.id);
        due.status = "failed";
        return {};
      }
      if (name === "reserve_artisan_debit") {
        due.status = "processing";
        return { data: { ...attempt } };
      }
      if (name === "record_artisan_debit") {
        assert.equal(args.p_intent, attempt.intent_id);
        due.status = args.p_state;
        return {};
      }
      throw Error(name);
    },
  };
  const stripe = {
    mandates: {
      retrieve: async () => ({
        id: "mandate_x",
        livemode: false,
        status: stats.active ? "active" : "inactive",
        payment_method: "pm_x",
        type: "multi_use",
        payment_method_details: { type: "sepa_debit" },
      }),
    },
    paymentIntents: {
      create: async (o: any, k: any) => {
        assert.equal(o.confirm, false);
        assert.equal(o.amount, 3025);
        assert.equal(k.idempotencyKey, "dd-create-try");
        stats.creates++;
        return pi;
      },
      retrieve: async () => pi,
      confirm: async (id: string, o: any, k: any) => {
        assert.equal(attempt.intent_id, id);
        assert.equal(o.mandate, "mandate_x");
        assert.equal(k.idempotencyKey, "dd-confirm-try");
        stats.confirms++;
        pi.status = "processing";
        if (stats.timeout) throw Error("response lost");
        return pi;
      },
      cancel: async () => {
        stats.cancels++;
        pi.status = "canceled";
        return pi;
      },
    },
    checkout: {
      sessions: {
        retrieve: async () => ({
          id: "cs_x",
          customer: "cus_x",
          livemode: false,
          mode: "setup",
          client_reference_id: "m",
          metadata: { dd_setup: "m" },
          status: "complete",
          setup_intent: "seti_x",
        }),
      },
    },
    setupIntents: {
      retrieve: async () => ({
        status: "succeeded",
        customer: "cus_x",
        payment_method: "pm_x",
        mandate: "mandate_x",
        livemode: false,
        metadata: { dd_setup: "m" },
        usage: "off_session",
      }),
    },
  };
  const service = loadModule(
    "lib/features/artisan-dues/collection.ts",
    {
      "@/lib/supabase/server": { ...fakeServerHelpers({ db }), adminClient: () => db },
      "@/lib/supabase/stripe": { stripeClient: () => stripe },
      "./stripe-fees": { verifyArtisanStripeFee: async () => stats.allow },
    },
    env,
  ) as any;
  return { env, service, stats, pi, due, mandate, attempt, stripe };
}
test("SEPA : 30 € de commission plus le tarif accepté, une seule confirmation même après une réponse perdue", async () => {
  const { service, stats, pi, due } = fixture();
  stats.timeout = true;
  await assert.rejects(service.collect("due", "a", false));
  assert.equal(due.status, "processing");
  await service.collect("due", "a", false);
  assert.equal(stats.creates, 1);
  assert.equal(stats.confirms, 1);
  Object.assign(pi, {
    status: "succeeded",
    amount_received: 3025,
    latest_charge: {
      paid: true,
      status: "succeeded",
      amount_refunded: 0,
      refunded: false,
      disputed: false,
      payment_method_details: { sepa_debit: { mandate: "mandate_x" } },
    },
  });
  const event = { type: "payment_intent.succeeded", livemode: false, data: { object: { id: "pi_x" } } };
  await service.debitEvent(event);
  assert.equal(due.status, "paid");
  await service.collect("due", "a", false);
  assert.equal(stats.confirms, 1);
  pi.latest_charge.disputed = true;
  await service.debitEvent({
    type: "charge.dispute.created",
    livemode: false,
    data: { object: { payment_intent: "pi_x" } },
  });
  assert.equal(due.status, "disputed");
});
test("un mandat révoqué empêche la confirmation, un mauvais artisan ou un remboursement empêche la réservation", async () => {
  const { service, stats, due, mandate } = fixture();
  await assert.rejects(service.collect("due", "intrus", false));
  due.kind = "stripe_fee";
  stats.allow = false;
  await assert.rejects(service.collect("due", "a", false));
  assert.equal(stats.creates, 0);
  due.kind = "cash_commission";
  stats.active = false;
  await service.collect("due", "a", false);
  assert.equal(stats.cancels, 1);
  assert.equal(stats.confirms, 0);
  assert(mandate.inactive_at);
  assert.equal(due.status, "failed");
});
test("mandat souscrit uniquement après relecture de Stripe et jamais en cas de tarif modifié", async () => {
  const { service, mandate, stats } = fixture();
  mandate.accepted_at = null;
  await assert.rejects(service.setup("a", "qa@example.test", 0), /tarif/);
  const event = {
    type: "checkout.session.completed",
    livemode: false,
    data: { object: { id: "cs_x", metadata: { dd_setup: "m" } } },
  };
  await service.debitEvent(event);
  assert(mandate.accepted_at);
  assert.equal(stats.confirms, 0);
  stats.active = false;
  await service.debitEvent({ type: "mandate.updated", livemode: false, data: { object: { id: "mandate_x" } } });
  assert(mandate.inactive_at);
});
test("un taux erroné empêche un nouveau débit, pas le suivi bancaire d’un débit en cours", async () => {
  const { service, env, stats } = fixture();
  env.PLATFORM_FEE_BPS = "1000";
  await assert.rejects(service.collect("due", "a", false));
  assert.equal(stats.creates, 0);
});

test("Only a definitive creation rejection releases an unbound attempt", async () => {
  for (const type of ["StripeInvalidRequestError", "StripeConnectionError"]) {
    const { stripe, service, due } = fixture();
    stripe.paymentIntents.create = async () => {
      throw Object.assign(Error("create"), { type, statusCode: 400 });
    };
    await assert.rejects(service.collect("due", "a", false));
    assert.equal(due.status, type === "StripeInvalidRequestError" ? "failed" : "processing");
  }
});
