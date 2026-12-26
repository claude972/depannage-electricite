// p6.7 — the client keeps its own billing name and address (migration 20261226120004).
import assert from "node:assert/strict";
import test from "node:test";
import { loadModule, fakeServerHelpers } from "./documents/harness";

type Result = { data?: unknown; error?: { code: string; message: string } | null };
function harness(answer: (name: string) => Result = () => ({})) {
  const calls: { rpc: string; args?: unknown }[] = [];
  const db = { rpc: async (rpc: string, args?: unknown) => { calls.push({ rpc, args }); return { data: null, error: null, ...answer(rpc) }; } };
  const route = loadModule("app/api/billing-contact/route.ts", { "@/lib/supabase/server": fakeServerHelpers({ db }) }) as { GET(r: Request): Promise<Response>; PUT(r: Request): Promise<Response> };
  const url = "https://app.example.test/api/billing-contact";
  return { calls, get: () => route.GET(new Request(url)), put: (body: unknown, origin = "https://app.example.test") => route.PUT(new Request(url, { method: "PUT", headers: { origin }, body: JSON.stringify(body) })) };
}
const contact = { legal_name: "Client QA", address: "4 rue de test QA", version: 2, updated_at: "2026-12-26T12:00:00+00:00" };

test("the client reads its billing details, or the suggestion drawn from its last dossier", async () => {
  const empty = await harness(() => ({ data: { contact: null, suggested: { legal_name: "Client QA", address: "12 rue de test QA, 97200 Commune QA" } } })).get();
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), { contact: null, suggested: { legal_name: "Client QA", address: "12 rue de test QA, 97200 Commune QA" } });
  assert.equal(empty.headers.get("Cache-Control"), "private, no-store");
  assert.equal((await harness(() => ({ data: { contact: "x" } })).get()).status, 503);
});

test("the client records them with the current version; refusals are told in French", async () => {
  const h = harness(() => ({ data: { contact } }));
  const saved = await h.put({ legal_name: "  Client QA ", address: "4 rue de test QA", expected_version: 1 });
  assert.deepEqual([saved.status, await saved.json()], [200, { contact }]);
  assert.deepEqual(structuredClone(h.calls), [{ rpc: "set_own_billing_contact", args: { p_legal_name: "Client QA", p_address: "4 rue de test QA", p_expected_version: 1 } }]);
  for (const [body, message] of [
    [{ legal_name: "", address: "4 rue de test QA", expected_version: null }, "Indiquez le nom à porter sur vos factures."],
    [{ legal_name: "Client QA", address: "x", expected_version: null }, "Indiquez l’adresse complète à porter sur vos factures."],
    [{ legal_name: "Client QA", address: "4 rue de test QA", expected_version: null, siret: "12345678901234" }, "Vérifiez les informations saisies."],
  ] as [unknown, string][]) {
    const refused = harness(), response = await refused.put(body);
    assert.deepEqual([response.status, (await response.json()).error, refused.calls.length], [422, message, 0]);
  }
  const stale = await harness(() => ({ error: { code: "P0001", message: "Billing contact revision changed" } })).put({ legal_name: "Client QA", address: "4 rue de test QA", expected_version: 1 });
  assert.deepEqual([stale.status, (await stale.json()).error], [409, "Ces coordonnées ont changé entre-temps. Rechargez la page puis recommencez."]);
  const artisan = await harness(() => ({ error: { code: "42501", message: "denied" } })).put({ legal_name: "Artisan QA", address: "4 rue de test QA", expected_version: null });
  assert.deepEqual([artisan.status, (await artisan.json()).error], [403, "Ces coordonnées sont réservées aux comptes client."]);
});
