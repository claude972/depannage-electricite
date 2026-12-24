import assert from "node:assert/strict";
import test from "node:test";
import { handleNativePushDispatch, handleNativePushEnrollment } from "../lib/features/notifications/external-delivery/native-push";

const TOKEN = "ExponentPushToken[abcdefghijklmnop]", ID = "00000000-0000-4000-8000-000000000001", LEASE = "00000000-0000-4000-8000-000000000002";
const env = { NOTIFICATIONS_NATIVE_PUSH_PROVIDER: "expo", NOTIFICATION_DELIVERY_SECRET: "s".repeat(40) };
const target = { id: ID, lease_token: LEASE, token: TOKEN };

async function dispatch(reply: () => Promise<Response>, secret = env.NOTIFICATION_DELIVERY_SECRET, settings: Record<string, string> = env) {
  const calls: [string, Record<string, unknown>][] = [], sent: string[] = [];
  let left = 1;
  const response = await handleNativePushDispatch(new Request("https://app.example/api/internal/notifications/push", { method: "POST", headers: { authorization: `Bearer ${secret}` } }), settings,
    () => ({ rpc: async (name: string, args: Record<string, unknown>) => { calls.push([name, args]); return { data: name === "claim_native_push" ? (left-- > 0 ? target : null) : true, error: null }; } }) as never,
    (async (url: string, init: RequestInit) => { sent.push(url + String(init.body)); return reply(); }) as unknown as typeof fetch);
  return { response, calls, sent, outcome: calls.find(([name]) => name === "finish_native_push")?.[1].p_outcome };
}
const ticket = (data: unknown) => async () => Response.json({ data });

test("dispatch: each provider answer has its own outcome and only a constant text is sent", async () => {
  const ok = await dispatch(ticket({ status: "ok", id: "x" }));
  assert.equal(ok.outcome, "accepted");
  assert.equal(ok.sent.length, 1);
  assert.match(ok.sent[0], /^https:\/\/exp\.host\/--\/api\/v2\/push\/send/);
  assert.doesNotMatch(ok.sent[0], new RegExp(ID));
  assert.equal((await dispatch(ticket({ status: "error", details: { error: "DeviceNotRegistered" } }))).outcome, "expired");
  assert.equal((await dispatch(ticket({ status: "error", details: { error: "MessageRateExceeded" } }))).outcome, "failed");
  assert.equal((await dispatch(async () => new Response("", { status: 429 }))).outcome, "failed");
  assert.equal((await dispatch(async () => new Response("", { status: 502 }))).outcome, "uncertain");
  assert.equal((await dispatch(async () => { throw new Error("timeout"); })).outcome, "uncertain");
});

test("dispatch: a wrong secret or an inactive provider claims nothing", async () => {
  const wrong = await dispatch(ticket({ status: "ok" }), "x".repeat(40));
  assert.equal(wrong.response.status, 403); assert.equal(wrong.calls.length, 0);
  const off = await dispatch(ticket({ status: "ok" }), undefined, { NOTIFICATION_DELIVERY_SECRET: env.NOTIFICATION_DELIVERY_SECRET });
  assert.equal(off.response.status, 503); assert.equal(off.calls.length, 0);
});

test("enrollment: identity comes from the session, foreign tokens and extra fields are refused", async () => {
  const calls: Record<string, unknown>[] = [];
  const post = (body: unknown) => handleNativePushEnrollment(new Request("https://app.example/api/notifications/native-push", { method: "POST", body: JSON.stringify(body) }), {
    env, authenticate: async () => ({ actor: ID, session: LEASE }),
    admin: () => ({ rpc: async (_: string, args: Record<string, unknown>) => { calls.push(args); return { data: { opted_in: true, dispatch_enabled: true, device: "current" }, error: null }; } }) as never,
  });
  assert.deepEqual(await (await post({ action: "register", token: TOKEN, platform: "ios" })).json(), { available: true, device: "current" });
  assert.equal(calls[0].p_actor, ID); assert.equal(calls[0].p_session, LEASE);
  for (const body of [{ action: "register", token: "https://x.example", platform: "ios" }, { action: "register", token: TOKEN, platform: "web" }, { action: "remove", actor: LEASE }])
    assert.equal((await post(body)).status, 422);
  assert.equal(calls.length, 1);
});
