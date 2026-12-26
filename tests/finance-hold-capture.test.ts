// paiement.4 — Finance capture of a card hold: closed by setting, second factor, existing ledger only.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeServerHelpers, loadModule, ApiError } from "./documents/harness";

const JOB = "20000000-0000-4000-8000-000000000001", CLIENT = "10000000-0000-4000-8000-000000000001", ARTISAN = "40000000-0000-4000-8000-000000000001", LEDGER = "70000000-0000-4000-8000-000000000001";
type Options = { open?: boolean; configured?: boolean; authorize?: { code: string; message?: string }; reason?: string | null; qualified?: boolean };
function fixture(o: Options = {}) {
  const calls: string[] = [];
  const ledger = { id: LEDGER, actor_id: CLIENT, status: "processing" };
  const db = { rpc: async (name: string, args: Record<string, unknown>) => {
    calls.push(name);
    if (name === "authorize_finance_hold_capture") return o.authorize ? { data: null, error: o.authorize } : { data: CLIENT, error: null };
    if (name === "finance_pending_hold_settlements") return { data: [{ intervention_id: JOB, completed_at: "2026-12-25T10:00:00Z", authorized_at: "2026-12-24T10:00:00Z", settlement_status: null }], error: null };
    if (name === "guest_settlement_source") { assert.deepEqual({ ...args }, { p_job: JOB, p_actor: CLIENT }); return { data: { actor_id: CLIENT, intervention_id: JOB, account_id: "acct_QA", artisan_id: ARTISAN, amount_cents: 10850, reason: o.reason ?? null }, error: null }; }
    if (name === "begin_guest_settlement_for") { assert.deepEqual({ ...args }, { p_intervention_id: JOB, p_actor: CLIENT }); return { data: LEDGER, error: null }; }
    return { data: null, error: null };
  } };
  const module = loadModule("lib/features/guest/finance-capture.ts", {
    "node:process": { env: o.open ? { GUEST_SETTLEMENT_FINANCE_CAPTURE: "true" } : {} },
    "@/lib/supabase/server": { ...fakeServerHelpers({ db }), authenticatedClient: async () => ({ db, user: { id: "operator" } }), adminClient: () => db, ApiError },
    "@/lib/features/guest/settlement-provider": {
      settlementConfigured: () => o.configured !== false,
      settlementProvider: () => ({ fee: 1000, live: false, stripe: {} }),
      qualifiedAccount: async () => { calls.push("provider_account"); return o.qualified !== false; },
      settlementLedger: async (_a: unknown, id: string, actor: string) => { assert.deepEqual([id, actor], [LEDGER, CLIENT]); return { ...ledger }; },
      executeSettlement: async () => { calls.push("execute"); ledger.status = "paid"; },
    },
  }) as { financeHoldCapture(r: Request, c: { params: Promise<{ id: string }> }): Promise<Response>; pendingHoldSettlements(r: Request): Promise<Response> };
  const post = (origin = "https://app.example", id = JOB) => module.financeHoldCapture(new Request(`https://app.example/api/platform-operations/finance/hold-settlements/${JOB}/capture`, { method: "POST", headers: { origin } }), { params: Promise.resolve({ id }) });
  return { calls, post, list: () => module.pendingHoldSettlements(new Request("https://app.example/api/platform-operations/finance/hold-settlements")) };
}

test("paiement.4 : fermé par réglage ⇒ refus avant toute autorisation, écriture ou lecture chez Stripe", async () => {
  const f = fixture();
  const r = await f.post();
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /fermé par réglage\. Rien n’a été débité/);
  assert.deepEqual(f.calls, []);
  const unconfigured = fixture({ open: true, configured: false });
  assert.equal((await unconfigured.post()).status, 503); assert.deepEqual(unconfigured.calls, []);
});
test("paiement.4 : réglage ouvert ⇒ autorisation Finance, puis le registre existant au nom du client, une seule exécution", async () => {
  const f = fixture({ open: true });
  const r = await f.post();
  assert.equal(r.status, 200);
  assert.equal((await r.json()).status, "paid");
  assert.deepEqual(f.calls, ["authorize_finance_hold_capture", "guest_settlement_source", "provider_account", "begin_guest_settlement_for", "execute"]);
});
test("paiement.4 : double authentification, périmètre, dossier non prêt et compte artisan inactif ⇒ rien n’est débité", async () => {
  const mfa = fixture({ open: true, authorize: { code: "PT403", message: "platform_mfa_required" } });
  const refused = await mfa.post();
  assert.equal(refused.status, 403); assert.equal((await refused.json()).code, "platform_mfa_required");
  assert.deepEqual(mfa.calls, ["authorize_finance_hold_capture"]);
  assert.equal((await fixture({ open: true, authorize: { code: "42501" } }).post()).status, 403);
  assert.equal((await fixture({ open: true, authorize: { code: "P0001", message: "Hold settlement is not pending" } }).post()).status, 409);
  for (const o of [{ reason: "quote_exceeds_hold" }, { qualified: false }]) {
    const f = fixture({ open: true, ...o });
    assert.equal((await f.post()).status, 409);
    assert.equal(f.calls.includes("begin_guest_settlement_for") || f.calls.includes("execute"), false);
  }
  const foreign = fixture({ open: true });
  assert.equal((await foreign.post("https://foreign.example")).status, 403); assert.deepEqual(foreign.calls, []);
});
test("paiement.4 : Finance voit les empreintes non réglées et si l’encaissement est ouvert", async () => {
  const closed = await (await fixture().list()).json();
  assert.equal(closed.capture_open, false);
  assert.deepEqual(closed.settlements.map((s: { intervention_id: string }) => s.intervention_id), [JOB]);
  assert.equal((await (await fixture({ open: true }).list()).json()).capture_open, true);
});

test("paiement.4 : un identifiant de dossier en majuscules désigne le même dossier", async () => {
  const f = fixture({ open: true });
  assert.equal((await f.post(undefined, JOB.toUpperCase())).status, 200);
});
