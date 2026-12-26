// The first site carries the real name of the organisation it creates; later sites never rename one.
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, fakeServerHelpers } from "./documents/harness";

const site = { name: "Résidence QA", type: "syndic", address: "12 rue de test", budget_cents: 0 };
function harness() {
  const calls: [string, Record<string, unknown>][] = [];
  const db = { rpc: async (name: string, args: Record<string, unknown>) => { calls.push([name, JSON.parse(JSON.stringify(args))]); return { data: { id: "s1" }, error: null }; } };
  const { POST } = loadModule("app/api/sites/route.ts", { "@/lib/supabase/server": fakeServerHelpers({ db }) }) as { POST(r: Request): Promise<Response> };
  const post = (body: unknown) => POST(new Request("https://app.example/api/sites", { method: "POST", headers: { origin: "https://app.example", "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  return { calls, post };
}
test("premier site : le nom saisi part avec la création ; sans nom ou avec une organisation, la commande existante est inchangée", async () => {
  const h = harness();
  assert.equal((await h.post({ ...site, organization_name: "  Syndic QA  " })).status, 201);
  assert.deepEqual(h.calls[0], ["create_first_site", { p_name: site.name, p_type: "syndic", p_address: site.address, p_budget_cents: 0, p_organization_name: "Syndic QA" }]);
  assert.equal((await h.post(site)).status, 201);
  assert.deepEqual(h.calls[1], ["create_site", { p_name: site.name, p_type: "syndic", p_address: site.address, p_budget_cents: 0, p_organization_id: null }]);
});
test("nom vide, trop long, avec caractère de contrôle ou joint à une organisation existante ⇒ refus sans écriture", async () => {
  const h = harness();
  for (const extra of [{ organization_name: "   " }, { organization_name: "a".repeat(161) }, { organization_name: "a\u0007b" }, { organization_name: "QA", organization_id: "10000000-0000-4000-8000-000000000001" }])
    assert.ok((await h.post({ ...site, ...extra })).status >= 400);
  assert.equal(h.calls.length, 0);
});
