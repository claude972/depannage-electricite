// Exits of a dossier at the API (2026-12-26): release by the artisan, closure by the administrator,
// late cancellation by the client and the real cause of a refused offer. Real route handlers; the
// database and the card-hold release are faked.
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, ApiError, fakeServerHelpers } from "./documents/harness";

const JOB = "20000000-0000-4000-8000-000000000001", CLIENT = "10000000-0000-4000-8000-000000000001";
type Rpc = { data?: unknown; error?: { code: string; message?: string } | null };
function fixture(answers: Record<string, Rpc>) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const released: string[] = [];
  const db = { rpc: async (name: string, args: Record<string, unknown> = {}) => { calls.push({ name, args }); const a = answers[name] ?? {}; return { data: a.data ?? null, error: a.error ?? null }; } };
  const helpers = fakeServerHelpers({ db });
  // Same contract as the real dbError for the part under test: a named P0001 keeps its own words.
  const dbError = (error: { code?: string; message?: string } | null, refusals?: { messages?: Record<string, string> }) => {
    if (error?.code === "P0001" && error.message && refusals?.messages && Object.hasOwn(refusals.messages, error.message)) throw new ApiError(409, refusals.messages[error.message]);
    helpers.dbError(error);
  };
  const overrides = { "@/lib/supabase/server": { ...helpers, dbError }, "@/lib/features/guest/card-hold": { releaseCancelledDossierHold: async (owner: string, id: string) => { released.push(`${owner}:${id}`); return "released"; } } };
  const ctx = { params: Promise.resolve({ id: JOB }) };
  const post = (file: string, body: unknown) => (loadModule(file, overrides).POST as (r: Request, c: typeof ctx) => Promise<Response>)(
    new Request("https://app.example/api", { method: "POST", headers: { "content-type": "application/json", origin: "https://app.example" }, body: JSON.stringify(body) }), ctx);
  return { calls, released, operations: (body: unknown) => post("app/api/interventions/[id]/operations/route.ts", body), actions: (body: unknown) => post("app/api/interventions/[id]/actions/route.ts", body) };
}

test("release_mission: a reason is required, the command is forwarded, a late release is refused in plain words", async () => {
  const ok = fixture({});
  assert.equal((await ok.operations({ action: "release_mission", reason: "  " })).status, 422);
  assert.equal(ok.calls.length, 0, "no command without a reason");
  const done = await ok.operations({ action: "release_mission", reason: " Retenu sur un autre chantier " });
  assert.equal(done.status, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(ok.calls)), [{ name: "release_mission", args: { p_id: JOB, p_reason: "Retenu sur un autre chantier" } }]);
  assert.deepEqual(ok.released, [], "releasing a mission never touches a card hold");
  const late = await fixture({ release_mission: { error: { code: "P0001", message: "Mission can no longer be released" } } }).operations({ action: "release_mission", reason: "Motif" });
  assert.equal(late.status, 409);
  assert.match((await late.json()).error, /ne peut plus être rendue/);
});
test("admin_close: reason required, card hold released after the closure, refusals named", async () => {
  const ok = fixture({ admin_close_intervention: { data: { id: JOB, client_id: CLIENT, status: "cancelled" } } });
  assert.equal((await ok.operations({ action: "admin_close", reason: "" })).status, 422);
  const done = await ok.operations({ action: "admin_close", reason: "Client injoignable" });
  assert.equal(done.status, 200);
  assert.equal((await done.json()).card_hold, "released");
  assert.deepEqual(JSON.parse(JSON.stringify(ok.calls)), [{ name: "admin_close_intervention", args: { p_id: JOB, p_reason: "Client injoignable" } }]);
  assert.deepEqual(ok.released, [`${CLIENT}:${JOB}`]);
  for (const [message, words] of [["Dossier already closed", /déjà réglé ou annulé/], ["Payment exists for dossier", /Un paiement existe/], ["Checkout freezes intervention", /règlement est en cours/]] as const) {
    const refused = fixture({ admin_close_intervention: { error: { code: "P0001", message } } });
    const response = await refused.operations({ action: "admin_close", reason: "Motif" });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, words);
    assert.deepEqual(refused.released, [], "nothing is released when the closure is refused");
  }
  const forbidden = await fixture({ admin_close_intervention: { error: { code: "42501" } } }).operations({ action: "admin_close", reason: "Motif" });
  assert.equal(forbidden.status, 403);
});
test("reassign: a dossier already started is refused with its reason", async () => {
  const response = await fixture({ reassign_intervention: { error: { code: "22023" } } }).operations({ action: "reassign", artisan_id: null, reason: "Motif" });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /ne peut plus être réaffecté/);
  const same = await fixture({ reassign_intervention: { error: { code: "P0001", message: "Artisan already assigned" } } }).operations({ action: "reassign", artisan_id: "22222222-2222-4222-8222-222222222222", reason: "Motif" });
  assert.deepEqual([same.status, (await same.json()).error], [409, "Cet artisan est déjà attribué au dossier."]);
});
test("accept_mission: the refusal names the artisan's own limit, or an offer already taken — never both", async () => {
  const full = fixture({ intervention_action: { error: { code: "42501" } }, artisan_capacity_reached: { data: 3 } });
  const limit = await full.actions({ action: "accept_mission" });
  assert.equal(limit.status, 409);
  assert.equal((await limit.json()).error, "Vous avez déjà 3 missions en cours. Terminez-en une avant d’en accepter une nouvelle.");
  const taken = await fixture({ intervention_action: { error: { code: "42501" } }, artisan_capacity_reached: { data: null } }).actions({ action: "accept_mission" });
  assert.equal(taken.status, 403);
  const words = (await taken.json()).error as string;
  assert.match(words, /n’est plus disponible/);
  assert.doesNotMatch(words, /maximum|missions en cours/);
});
test("cancel: after the artisan has left the client is told why", async () => {
  const gone = await fixture({ intervention_action: { error: { code: "P0001", message: "Artisan already on the way" } } }).actions({ action: "cancel" });
  assert.equal(gone.status, 409);
  assert.match((await gone.json()).error, /déjà en route/);
});
test("report: a frozen report is refused with its reason, and a dated addendum is forwarded", async () => {
  const COMMAND = "30000000-0000-4000-8000-000000000001";
  const save = { action: "save_report", command_id: COMMAND, summary: "Remplacement du disjoncteur.", checks: [], signature_name: "Jean Essai" };
  for (const [message, words] of [["report_locked_signed", /a signé ce compte rendu.*complément daté/], ["report_locked_paid", /dossier est réglé.*complément daté/], ["report_locked_dispute", /litige est en cours/]] as const) {
    const response = await fixture({ save_intervention_report: { error: { code: "P0001", message } } }).operations(save);
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, words);
  }
  const ok = fixture({ add_intervention_report_addendum: { data: { id: COMMAND } } });
  assert.equal((await ok.operations({ action: "add_report_addendum", command_id: COMMAND, body: "court" })).status, 422);
  assert.equal((await ok.operations({ action: "add_report_addendum", command_id: COMMAND, body: " Contrôle refait le lendemain. " })).status, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(ok.calls)), [{ name: "add_intervention_report_addendum", args: { p_id: JOB, p_command_id: COMMAND, p_body: "Contrôle refait le lendemain." } }]);
});
