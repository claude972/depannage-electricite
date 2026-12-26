import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, fakeServerHelpers, IDS } from "./documents/harness";

const base = "https://test.example/api/artisan-dues";
function route(role: string, mfa = false) {
  const calls: any[] = [];
  const db = {
    from(table: string) {
      const one = async () => ({
        data:
          table === "profiles"
            ? { role }
            : table === "interventions"
              ? { id: IDS.intervention }
              : { intervention_id: IDS.intervention },
      });
      const q: any = {
        select: () => q,
        eq: (k: string, v: string) => {
          calls.push([k, v]);
          return q;
        },
        single: one,
        maybeSingle: one,
        order: () => q,
        limit: async () => ({ data: [] }),
      };
      return q;
    },
    rpc: async (name: string, args: any) => {
      calls.push([name, args]);
      return { data: true };
    },
  };
  const { GET, POST } = loadModule(
    "app/api/artisan-dues/route.ts",
    {
      "@/lib/supabase/server": { ...fakeServerHelpers({ db }), adminClient: () => db },
      "@/lib/features/platform-operations/http": { requireScope: async () => ({ mfa: { verified: mfa } }) },
      "@/lib/features/artisan-dues/collection": {
        activeMandate: async () => null,
        sepaFee: () => 25,
        collect: async (...a: any[]) => calls.push(["collect", ...a]),
      },
    },
    { STRIPE_SECRET_KEY: "sk_test_example" },
  ) as any;
  return {
    calls,
    get: (q = "") => GET(new Request(base + q)),
    post: (p: any, origin = "https://test.example") =>
      POST(new Request(base, { method: "POST", headers: { origin }, body: JSON.stringify(p) })),
  };
}
test("seul le client du dossier peut accéder à sa confirmation, sans montant fourni", async () => {
  const c = route("client");
  assert.equal((await c.get()).status, 422);
  assert.equal((await c.get("?invoice=1")).status, 403);
  assert.equal((await c.get("?intervention_id=" + IDS.intervention)).status, 200);
  assert(c.calls.some((x) => x[0] === "client_id"));
  assert(c.calls.some((x) => x[0] === "kind" && x[1] === "cash_commission"));
  const input = { action: "confirm", intervention_id: IDS.intervention };
  assert.equal((await c.post({ ...input, amount_cents: 1 })).status, 422);
  assert.equal((await c.post(input, "https://foreign.test")).status, 403);
  assert.equal((await c.post(input)).status, 200);
  assert.equal(c.calls.at(-1)[0], "respond_cash_commission");
  assert.equal(c.calls.at(-1)[1].p_confirm, true);
  assert.equal((await c.post({ action: "collect", id: IDS.quote })).status, 403);
  assert.equal((await route("artisan").post(input)).status, 403);
});
test("les débits artisan sont limités à leur auteur et les décisions sont protégées par MFA", async () => {
  const a = route("artisan");
  assert.equal((await a.get()).status, 200);
  assert(a.calls.some((x) => x[0] === "artisan_id"));
  const collect = { action: "collect", id: IDS.quote };
  assert.equal((await a.post(collect)).status, 200);
  assert(a.calls.at(-1)[2]);
  const decision = { action: "approve", id: IDS.quote, reason: "Montant confirmé" };
  assert.equal((await a.post(decision)).status, 403);
  assert.equal((await route("admin").post(decision)).status, 403);
  const admin = route("admin", true);
  assert.equal((await admin.post({ ...decision, reason: " " })).status, 422);
  assert.equal((await admin.post(decision)).status, 200);
  assert.equal(admin.calls.at(-1)[0], "resolve_cash_commission");
  assert.equal((await admin.get("?invoice=1")).status, 200);
  assert(admin.calls.some((x) => x[0] === "status" && x[1] === "paid"));
});
test("aucune opération du minuteur sans un secret distinct", async () => {
  const env = { ARTISAN_COLLECTION_SECRET: "x".repeat(48) };
  let count = 0;
  const { POST } = loadModule(
    "app/api/artisan-dues/worker/route.ts",
    {
      "@/lib/features/artisan-dues/collection": {
        runCollections: async () => {
          count++;
          return { errors: 0 };
        },
      },
    },
    env,
  ) as any;
  const submit = (s: string) =>
    POST(new Request(base + "/worker", { method: "POST", headers: { authorization: "Bearer " + s } }));
  for (const bad of ["", "z".repeat(48)]) assert.equal((await submit(bad)).status, 403);
  assert.equal(count, 0);
  assert.equal((await submit(env.ARTISAN_COLLECTION_SECRET)).status, 200);
  assert.equal(count, 1);
});
