// ADM-02 — application-level decisions: a negative decision (corrections, refusal, suspension,
// reopening) is refused with 422 before any SQL command when its reason is missing or too short;
// with a reason the decision runs and the reason is written once to the artisan's decision log.
import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { loadModule, fakeServerHelpers } from "./documents/harness";
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function fixture(options: { role?: string; last?: unknown; status?: string; atomic?: unknown; reopen?: Response } = {}) {
  const calls: { table: string; method: string; body: unknown }[] = [];
  const db = createClient("https://example.supabase.co", "fake-publishable-key", { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { fetch: async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url), table = url.pathname.split("/").at(-1)!;
    let body: unknown = null; try { body = JSON.parse(String(init?.body)); } catch {}
    calls.push({ table, method: init?.method ?? "GET", body });
    // Without `atomic`, the database does not have the one-transaction command yet (PostgREST PGRST202).
    if (table === "record_artisan_application_decision") return options.atomic === undefined ? Response.json({ code: "PGRST202", message: "Could not find the function" }, { status: 404 }) : options.atomic instanceof Response ? options.atomic : Response.json(options.atomic);
    if (table === "reopen_artisan_application") return options.reopen ?? Response.json({ success: true, reason_recorded: true });
    if (table === "decide_artisan_application") return Response.json(null);
    if (table === "profiles") return Response.json({ role: options.role ?? "admin" });
    if (table === "artisan_profiles") return Response.json({ application_status: options.status ?? "changes_requested", application_version: 4 });
    if (table === "notifications") return init?.method === "POST" ? Response.json(null, { status: 201 }) : Response.json(options.last === undefined ? [] : [{ payload: options.last }]);
    return Response.json([]);
  } } });
  const mod = loadModule("app/api/admin/artisans/route.ts", { "@/lib/supabase/server": { ...fakeServerHelpers({ db }), adminClient: () => db } });
  const post = (body: Record<string, unknown>) => (mod.POST as (r: Request) => Promise<Response>)(new Request("https://app.example.test/api/admin/artisans", { method: "POST", headers: { "content-type": "application/json", origin: "https://app.example.test" }, body: JSON.stringify({ user_id: id(1), command_id: id(99), expected_version: 4, ...body }) }));
  return { calls, post };
}
const rpcCalls = (f: ReturnType<typeof fixture>) => f.calls.filter(c => c.table === "decide_artisan_application");
const logWrites = (f: ReturnType<typeof fixture>) => f.calls.filter(c => c.table === "notifications" && c.method === "POST");

test("negative decisions without a sufficient reason are 422 and reach neither the SQL command nor the log", async () => {
  for (const body of [{ action: "request_changes" }, { action: "suspend" }, { action: "request_changes", definitive: true }, { action: "suspend", reason: "court" }, { action: "request_changes", reason: "   " }, { action: "reopen" }, { action: "reopen", reason: "court" }]) {
    const f = fixture(); const r = await f.post(body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.match((await r.json()).error, /motif/i, JSON.stringify(body));
    assert.equal(rpcCalls(f).length, 0); assert.equal(logWrites(f).length, 0);
  }
});

test("a reasoned negative decision runs once and records its reason for the artisan; a refusal is marked definitive", async () => {
  const f = fixture(); const r = await f.post({ action: "request_changes", definitive: true, reason: "Activité hors périmètre, candidature non retenue." });
  assert.equal(r.status, 200); assert.deepEqual(await r.json(), { success: true, reason_recorded: true });
  assert.equal((rpcCalls(f)[0].body as { p_action: string }).p_action, "request_changes");
  const written = logWrites(f)[0].body as { recipient_id: string; title: string; payload: Record<string, unknown>; dedupe_key: string };
  assert.equal(written.recipient_id, id(1)); assert.equal(written.title, "Candidature refusée");
  assert.deepEqual(written.payload, { application_decision: "request_changes", reason: "Activité hors périmètre, candidature non retenue.", application_version: 4, definitive: true });
  assert.equal(written.dedupe_key, `application-decision:${id(99)}`);
  const g = fixture(); assert.equal((await g.post({ action: "suspend", definitive: true, reason: "Motif suffisamment long." })).status, 422);
  assert.equal(rpcCalls(g).length, 0);
});

test("approval and reactivation keep an optional reason", async () => {
  for (const action of ["approve", "reinstate"]) { const f = fixture(); assert.equal((await f.post({ action })).status, 200); assert.equal(rpcCalls(f).length, 1); assert.equal(logWrites(f).length, 0); }
});

test("reopen: administrators only, only for a refused application, never through the SQL decision command", async () => {
  const reason = "Pièces reçues par l’assistance, dossier rouvert.";
  // 2026-12-26: one SQL command (reopen_artisan_application) checks the role, the refusal and the
  // version, and writes the log entry in the same transaction; the route writes nothing itself.
  const refused = fixture();
  assert.equal((await refused.post({ action: "reopen", reason })).status, 200);
  assert.equal(rpcCalls(refused).length, 0); assert.equal(logWrites(refused).length, 0);
  const sent = refused.calls.find(c => c.table === "reopen_artisan_application")!.body as Record<string, unknown>;
  assert.deepEqual(sent, { p_user_id: id(1), p_expected_version: 4, p_command_id: id(99), p_reason: reason });
  const answer = async (code: string, message: string) => { const r = await fixture({ reopen: Response.json({ code, message }, { status: 400 }) }).post({ action: "reopen", reason }); return [r.status, (await r.json()).error]; };
  assert.deepEqual(await answer("P0001", "Application is not refused"), [409, "Seule une candidature refusée peut être rouverte."]);
  assert.deepEqual(await answer("P0001", "Artisan application revision conflict"), [409, "Ce dossier a changé depuis son affichage."]);
  assert.deepEqual(await answer("P0001", "Command replayed with a different reason"), [409, "Cette réouverture a déjà été enregistrée avec un autre motif. Rechargez le dossier."]);
  assert.deepEqual(await answer("P0002", "no data"), [404, "Cet artisan est introuvable."]);
  assert.deepEqual(await answer("42501", "permission denied"), [403, "Accès réservé à l’administration."]);
});

test("R-SRV-19: with the one-transaction command, the route writes nothing itself and reports what the database recorded", async () => {
  const atomicCalls = (f: ReturnType<typeof fixture>) => f.calls.filter(c => c.table === "record_artisan_application_decision");
  const f = fixture({ atomic: { success: true, reason_recorded: true } });
  const r = await f.post({ action: "request_changes", definitive: true, reason: "Activité hors périmètre, candidature non retenue." });
  assert.equal(r.status, 200); assert.deepEqual(await r.json(), { success: true, reason_recorded: true });
  assert.equal(atomicCalls(f).length, 1);
  const sent = atomicCalls(f)[0].body as Record<string, unknown>;
  assert.deepEqual([sent.p_action, sent.p_reason, sent.p_definitive], ["request_changes", "Activité hors périmètre, candidature non retenue.", true]);
  assert.equal(rpcCalls(f).length, 0, "no second decision command"); assert.equal(logWrites(f).length, 0, "no log write from the route");
  // A positive decision without reason: no reason_recorded field, as before.
  const g = fixture({ atomic: { success: true, reason_recorded: false } });
  assert.deepEqual(await (await g.post({ action: "approve" })).json(), { success: true });
  // A database refusal is never retried through the two-step path.
  const refused = fixture({ atomic: Response.json({ code: "42501", message: "permission denied" }, { status: 403 }) });
  const denied = await refused.post({ action: "suspend", reason: "Justificatifs non conformes au dossier." });
  assert.notEqual(denied.status, 200); assert.equal(rpcCalls(refused).length, 0); assert.equal(logWrites(refused).length, 0);
});

test("R-SRV-22: the reason is counted in characters like the database, not in UTF-16 units", async () => {
  // 5 emoji = 10 UTF-16 units but 5 characters: refused before any SQL command.
  const short = fixture({ atomic: { success: true, reason_recorded: true } });
  const r = await short.post({ action: "suspend", reason: "🔌⚡🔌⚡🔌" });
  assert.equal(r.status, 422); assert.match((await r.json()).error, /au moins 10 caractères/);
  assert.equal(short.calls.filter(c => c.table === "record_artisan_application_decision").length, 0);
  // 300 emoji = 600 UTF-16 units but 300 characters: accepted.
  const long = fixture({ atomic: { success: true, reason_recorded: true } });
  assert.equal((await long.post({ action: "suspend", reason: "⚡".repeat(300) })).status, 200);
});

test("R-SRV-21: a replay with another reason is a 409 that says so, never a 200", async () => {
  for (const message of ["Command replayed with a different reason", "Command identity conflict"]) {
    const f = fixture({ atomic: Response.json({ code: "P0001", message }, { status: 400 }) });
    const r = await f.post({ action: "suspend", reason: "Justificatifs non conformes au dossier." });
    assert.equal(r.status, 409); assert.match((await r.json()).error, /déjà été enregistrée avec un autre motif/);
    assert.equal(rpcCalls(f).length, 0); assert.equal(logWrites(f).length, 0);
  }
});
