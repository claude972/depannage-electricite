// Report a message, block a person (2026-12-26): the route and the shared contract. The database
// rules themselves are in tests/sql-message-safety-review.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { ApiError, fakeServerHelpers, loadModule } from "./documents/harness";
import { messageOffers, parseMessageSafety, SAFETY_COPY } from "../shared/message-safety";

const JOB = "20000000-0000-4000-8000-000000000001", MESSAGE = "30000000-0000-4000-8000-000000000001", PERSON = "10000000-0000-4000-8000-000000000001", TICKET = "40000000-0000-4000-8000-000000000001";
type Rpc = { data?: unknown; error?: { code: string; message?: string } | null };
function fixture(answers: Record<string, Rpc>) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const db = { rpc: async (name: string, args: Record<string, unknown> = {}) => { calls.push({ name, args }); const a = answers[name] ?? {}; return { data: a.data ?? null, error: a.error ?? null }; } };
  const helpers = fakeServerHelpers({ db });
  const dbError = (error: { code?: string; message?: string } | null, refusals?: { messages?: Record<string, string> }) => {
    if (error?.code === "P0001" && error.message && refusals?.messages && Object.hasOwn(refusals.messages, error.message)) throw new ApiError(409, refusals.messages[error.message]);
    helpers.dbError(error);
  };
  const overrides = { "@/lib/supabase/server": { ...helpers, dbError } };
  const post = (file: string, body: unknown) => (loadModule(file, overrides).POST as (r: Request) => Promise<Response>)(
    new Request("https://app.example/api", { method: "POST", headers: { "content-type": "application/json", origin: "https://app.example" }, body: JSON.stringify(body) }));
  return {
    calls,
    safety: (body: unknown) => post("app/api/messages/safety/route.ts", body),
    send: (body: unknown) => post("app/api/messages/route.ts", body),
    read: (query: string) => (loadModule("app/api/messages/safety/route.ts", overrides).GET as (r: Request) => Promise<Response>)(new Request(`https://app.example/api${query}`)),
  };
}
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

test("report: a known reason is required, « Autre » needs words, the receipt is checked", async () => {
  const ok = fixture({ report_message: { data: { ticket_id: TICKET, replayed: false } } });
  assert.equal((await ok.safety({ action: "report", message_id: MESSAGE })).status, 422);
  assert.equal((await ok.safety({ action: "report", message_id: MESSAGE, reason: "spam" })).status, 422);
  assert.equal((await ok.safety({ action: "report", message_id: MESSAGE, reason: "other", details: " " })).status, 422);
  assert.equal(ok.calls.length, 0);
  const done = await ok.safety({ action: "report", message_id: MESSAGE, reason: "insult", details: " Il insiste. " });
  assert.equal(done.status, 200);
  assert.deepEqual(await done.json(), { ticket_id: TICKET, replayed: false });
  assert.deepEqual(plain(ok.calls), [{ name: "report_message", args: { p_message_id: MESSAGE, p_reason: "insult", p_details: "Il insiste." } }]);
  const refused = await fixture({ report_message: { error: { code: "P0001", message: "Message cannot be reported" } } }).safety({ action: "report", message_id: MESSAGE, reason: "insult" });
  assert.deepEqual([refused.status, (await refused.json()).error], [409, "Ce message ne peut pas être signalé."]);
  assert.equal((await fixture({ report_message: { data: {} } }).safety({ action: "report", message_id: MESSAGE, reason: "insult" })).status, 503);
});

test("block and unblock: the person is named by the message, the answer must match the command", async () => {
  const ok = fixture({ block_message_author: { data: { user_id: PERSON, blocked: true } }, unblock_user: { data: { user_id: PERSON, blocked: false } } });
  assert.equal((await ok.safety({ action: "block", user_id: PERSON })).status, 422);
  assert.equal((await ok.safety({ action: "block", message_id: MESSAGE })).status, 200);
  assert.equal((await ok.safety({ action: "unblock", user_id: PERSON })).status, 200);
  assert.deepEqual(plain(ok.calls), [{ name: "block_message_author", args: { p_message_id: MESSAGE } }, { name: "unblock_user", args: { p_user_id: PERSON } }]);
  assert.equal((await fixture({ block_message_author: { data: { user_id: PERSON, blocked: false } } }).safety({ action: "block", message_id: MESSAGE })).status, 503);
  const refused = await fixture({ block_message_author: { error: { code: "P0001", message: "Person cannot be blocked" } } }).safety({ action: "block", message_id: MESSAGE });
  assert.deepEqual([refused.status, (await refused.json()).error], [409, "Cette personne ne peut pas être bloquée."]);
});

test("the state of a conversation is read for one dossier only", async () => {
  const state = { writing_blocked: false, reported_messages: [MESSAGE], authors: [{ user_id: PERSON, can_block: true }], blocked: [{ user_id: PERSON, name: "Alain Exemple", blocked_at: "2026-12-26T10:00:00+00:00" }] };
  const ok = fixture({ conversation_safety: { data: state } });
  assert.equal((await ok.read("")).status, 422);
  assert.equal((await ok.read(`?intervention_id=${JOB}&x=1`)).status, 422);
  const response = await ok.read(`?intervention_id=${JOB}`);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), state);
  assert.deepEqual(plain(ok.calls), [{ name: "conversation_safety", args: { p_intervention_id: JOB } }]);
});

test("a blocked author is told so when sending, never « l’état du dossier a changé »", async () => {
  const response = await fixture({ send_message: { error: { code: "P0001", message: "Messages refused by recipient" } } }).send({ intervention_id: JOB, command_id: MESSAGE, body: "Bonjour" });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, SAFETY_COPY.writingBlocked);
});

test("the screen offers only what the server allows, and nothing on an unusable answer", () => {
  const safety = parseMessageSafety({ writing_blocked: false, reported_messages: ["m1"], authors: [{ user_id: "a", can_block: true }, { user_id: "b", can_block: false }], blocked: [] });
  assert.deepEqual(messageOffers(safety, { id: "m1", author_id: "a" }), { report: false, block: true, reported: true });
  assert.deepEqual(messageOffers(safety, { id: "m2", author_id: "b" }), { report: true, block: false, reported: false });
  assert.deepEqual(messageOffers(safety, { id: "m3", author_id: "administration" }), { report: false, block: false, reported: false });
  assert.deepEqual(messageOffers(null, { id: "m2", author_id: "a" }), { report: false, block: false, reported: false });
  assert.equal(parseMessageSafety({ writing_blocked: false }), null);
  assert.equal(parseMessageSafety("x"), null);
});

test("moderation: the original, private photo, permission checks and confirmed state", async () => {
  const stamp = "2026-12-26T14:00:00+00:00";
  const message = { id: MESSAGE, intervention_id: JOB, author_name: "Exemple", author_role: "artisan", reference: "INT-200000", body: "Contenu", photo_path: "private/photo.jpg", created_at: stamp, removal: null, reports: 1 };
  const removed = { ...message, removal: { removed_at: stamp, removed_by: "Agent", reason: "Insultes" } };
  const calls: unknown[] = [], signed: string[] = [];
  let denied = true;
  const db = { rpc: async (name: string, args: Record<string, unknown>) => {
    calls.push([name, args]);
    return denied ? { error: { code: "42501" } } : { data: { can_moderate: true, message: args.p_action === "remove" ? removed : message } };
  } };
  const route = loadModule("app/api/support/[id]/message/route.ts", {
    "@/lib/supabase/server": { ...fakeServerHelpers({ db }), adminClient: () => db },
    "@/lib/features/documents/signed-url": { signPrivateDocument: async (_db: unknown, path: string) => { signed.push(path); return "https://example.test/signed"; } },
  });
  const call = (query = "", body?: unknown) => {
    const method = body === undefined ? "GET" : "POST";
    const request = new Request("https://app.example/api/support/" + TICKET + "/message" + query, {
      method, headers: { "content-type": "application/json", origin: "https://app.example" }, body: JSON.stringify(body),
    });
    return (route[method] as (request: Request, context: unknown) => Promise<Response>)(request, { params: Promise.resolve({ id: TICKET }) });
  };
  assert.equal((await call("?photo=1")).status, 403);
  assert.deepEqual(signed, []);
  denied = false;
  const response = await call();
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const { photo_path, ...visible } = message;
  assert.deepEqual(await response.json(), { can_moderate: true, message: { ...visible, photo: true } });
  assert.equal((await call("?photo=1")).status, 200);
  assert.deepEqual(signed, [photo_path]);
  assert.equal((await call("?photo=1&x=1")).status, 422);
  assert.equal((await call("", { action: "remove", reason: "  " })).status, 422);
  assert.equal(calls.length, 3);
  assert.equal((await (await call("", { action: "remove", reason: " Insultes " })).json()).message.removal.reason, "Insultes");
  assert.equal((await (await call("", { action: "restore" })).json()).message.removal, null);
  assert.deepEqual(plain(calls.slice(-2)), [
    ["moderate_reported_message", { p_ticket: TICKET, p_action: "remove", p_reason: "Insultes" }],
    ["moderate_reported_message", { p_ticket: TICKET, p_action: "restore", p_reason: "" }],
  ]);
});
