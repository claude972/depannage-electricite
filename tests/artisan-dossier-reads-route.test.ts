// Reads added for the artisan's dossier (2026-12-26): follow-up of the client's review, and the state of the
// internal approval of his current quote. Real route handlers, faked database.
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, fakeServerHelpers } from "./documents/harness";

const JOB = "20000000-0000-4000-8000-000000000001", QUOTE = "30000000-0000-4000-8000-000000000001";
type Rpc = { data?: unknown; error?: { code: string } | null };
const get = async (file: string, answers: Record<string, Rpc>, id = JOB) => {
  const calls: { name: string; args: unknown }[] = [];
  // Every table read of the operations route answers empty, except the dossier itself.
  const table = (name: string) => {
    const chain: Record<string, unknown> = { maybeSingle: async () => ({ data: name === "interventions" ? { id: JOB, travel_stage: "planned", report_evidence_required: false } : null, error: null }), limit: async () => ({ data: [], error: null }) };
    for (const k of ["select", "eq", "in", "order"]) chain[k] = () => chain;
    return chain;
  };
  const db = { from: table, rpc: async (name: string, args: unknown) => { calls.push({ name, args }); const a = answers[name] ?? {}; return { data: a.data ?? null, error: a.error ?? null }; } };
  const route = loadModule(file, { "@/lib/supabase/server": fakeServerHelpers({ db }) }).GET as (r: Request, c: unknown) => Promise<Response>;
  const response = await route(new Request("https://app.example/api"), { params: Promise.resolve({ id }) });
  return { status: response.status, cache: response.headers.get("cache-control") ?? "", body: await response.json(), calls };
};
const REVIEW = "app/api/interventions/[id]/review-follow-up/route.ts", OPERATIONS = "app/api/interventions/[id]/operations/route.ts";

test("review-follow-up: private answer; refusal of the database kept; unreadable answer never shown", async () => {
  const body = { review: null, contestations: [] };
  const ok = await get(REVIEW, { artisan_review_follow_up: { data: body } });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, body);
  assert.match(ok.cache, /private, no-store/);
  assert.deepEqual(JSON.parse(JSON.stringify(ok.calls)), [{ name: "artisan_review_follow_up", args: { p_intervention_id: JOB } }]);
  assert.equal((await get(REVIEW, { artisan_review_follow_up: { error: { code: "42501" } } })).status, 403);
  assert.equal((await get(REVIEW, { artisan_review_follow_up: { data: { review: "x" } } })).status, 503);
  const bad = await get(REVIEW, {}, "nope");
  assert.deepEqual([bad.status, bad.calls.length], [422, 0]);
});
test("operations: the approval state of the current quote is given; a failed read never blocks the dossier", async () => {
  const refused = await get(OPERATIONS, { artisan_quote_approval_state: { data: { quote_id: QUOTE, state: "rejected" } } });
  assert.equal(refused.status, 200, JSON.stringify(refused.body));
  assert.deepEqual(refused.body.quote_approval, { quote_id: QUOTE, state: "rejected" });
  const failed = await get(OPERATIONS, { artisan_quote_approval_state: { error: { code: "XX000" } } });
  assert.deepEqual([failed.status, failed.body.quote_approval], [200, null]);
});
