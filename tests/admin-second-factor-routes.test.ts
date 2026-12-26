// securite.3 — the administration routes when the account has a second factor and the session has
// not passed it: is_admin() answers false (migration 20261226120001) although the role is still
// « admin ». The real error helpers run; only the database clients are fake.
import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./documents/harness";
import { PLATFORM_MFA_MESSAGE, PLATFORM_MFA_REQUIRED } from "../shared/platform-mfa";

const id = "10000000-0000-4000-8000-000000000001", me = "10000000-0000-4000-8000-000000000009";
type Route = Record<"GET" | "POST", (request: Request, context?: unknown) => Promise<Response>>;
function harness(file: string, options: { trusted?: boolean; role?: string; rpcError?: { code: string; message: string } } = {}) {
  const session: string[] = [], service: string[] = [];
  const client = (seen: string[], role: string) => ({
    from: (table: string) => {
      seen.push(table);
      const answer = table === "profiles" ? { data: { role }, error: null } : { data: null, error: null };
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "eq", "in", "not", "order", "limit"]) chain[method] = () => chain;
      chain.single = chain.maybeSingle = async () => answer;
      chain.then = (resolve: (value: unknown) => unknown) => resolve(answer);
      return chain;
    },
    rpc: async (name: string) => {
      seen.push(`rpc:${name}`);
      return name === "is_admin" ? { data: options.trusted === true, error: null } : { data: null, error: options.rpcError ?? null };
    },
  });
  const real = loadModule("lib/supabase/server.ts", { "next/headers": { cookies: async () => ({ getAll: () => [], set() {} }) } });
  const server = { ...real, authenticatedClient: async () => ({ db: client(session, options.role ?? "admin"), user: { id: me } }), adminClient: () => { service.push("client"); return client(service, "artisan"); } };
  const route = loadModule(file, { "@/lib/supabase/server": server }) as unknown as Route;
  return { route, session, service };
}
const url = "https://app.example.test/api/x";

test("reading routes ask for the code before any reading, the service key included", async () => {
  for (const [file, query] of [
    ["app/api/admin/artisans/route.ts", ""], ["app/api/admin/artisans/route.ts", `?user_id=${id}`],
    ["app/api/admin/operations-status/route.ts", ""], ["app/api/admin/directory/route.ts", "?kind=clients"],
    ["app/api/admin/interventions/route.ts", ""], ["app/api/admin/interventions/route.ts", `?id=${id}`],
    ["app/api/artisan/route.ts", `?user_id=${id}`],
  ]) {
    const h = harness(file), response = await h.route.GET(new Request(url + query));
    assert.equal(response.status, 403, file + query);
    assert.deepEqual(await response.json(), { error: PLATFORM_MFA_MESSAGE, code: PLATFORM_MFA_REQUIRED }, file + query);
    assert.deepEqual([[...h.session], h.service], [["profiles", "rpc:is_admin"], []], file + query);
    // Any other account is refused as before, and never asked for a code.
    const other = await harness(file, { role: "client" }).route.GET(new Request(url + query));
    assert.equal(other.status, 403); assert.equal("code" in await other.json(), false, file + query);
  }
  const trusted = harness("app/api/admin/artisans/route.ts", { trusted: true });
  await trusted.route.GET(new Request(`${url}?user_id=${id}`));
  assert.ok(trusted.service.length > 0, "with the code, the reading goes on");
});

test("the artisan's own dossier is read without asking for administration rights", async () => {
  const h = harness("app/api/artisan/route.ts", { role: "artisan" });
  assert.equal((await h.route.GET(new Request(url))).status, 200);
  assert.equal(h.session.includes("rpc:is_admin"), false);
});

test("a command that asks for the code answers 403 with its reason on every route, never « indisponible »", async () => {
  const rpcError = { code: "PT403", message: PLATFORM_MFA_REQUIRED }, ranges = Object.fromEntries(["outage", "panel", "socket", "lighting", "diagnostic"].map(key => [key, { min_cents: 100, max_cents: 200 }]));
  const reason = "Motif suffisamment long.";
  process.env.INDICATIVE_PRICE_PUBLICATION_ENABLED = "true";
  for (const [file, method, body] of [
    ["app/api/admin/indicative-prices/route.ts", "POST", { action: "stage", command_id: id, expected_version: 1, ranges, reason }],
    ["app/api/admin/indicative-prices/publication/route.ts", "POST", { command_id: id, expected_active_version: 1, expected_latest_version: 2, reason }],
    ["app/api/warranty/[id]/corrective/route.ts", "POST", { intervention_id: id }],
    ["app/api/artisan/credentials/[id]/reviews/route.ts", "GET", null],
  ] as const) {
    const h = harness(file, { trusted: false, rpcError });
    const response = await h.route[method](new Request(url, { method, ...(body ? { headers: { origin: "https://app.example.test" }, body: JSON.stringify(body) } : {}) }), { params: Promise.resolve({ id }) });
    assert.equal(response.status, 403, file);
    assert.deepEqual(await response.json(), { error: PLATFORM_MFA_MESSAGE, code: PLATFORM_MFA_REQUIRED }, file);
  }
});
