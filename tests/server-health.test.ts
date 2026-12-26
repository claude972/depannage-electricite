import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { transformSync } from "esbuild";
import { ApiError, fakeServerHelpers, loadModule, ROOT } from "./documents/harness";

const capture = async (work: () => unknown) => {
  const lines: string[] = [], original = console.error;
  console.error = (line: string) => { lines.push(line); };
  try { await work(); } finally { console.error = original; }
  return lines.map(line => JSON.parse(line));
};

test("health: 200 or 503 without any detail, one bounded database read for a burst of calls", async () => {
  const code = transformSync(readFileSync(path.join(ROOT, "app/api/health/route.ts"), "utf8"), { loader: "ts", format: "cjs", target: "es2022" }).code;
  for (const [failure, status] of [[null, 200], [{ code: "57P03", message: "PRIVATE the database system is starting up" }, 503]] as const) {
    const signals: AbortSignal[] = [], logged: unknown[] = [];
    const query = { select: () => query, limit: () => query, abortSignal: async (signal: AbortSignal) => { signals.push(signal); return { error: failure }; } };
    const module = { exports: {} as { GET: () => Promise<Response> } };
    const fakes: Record<string, unknown> = { "@/lib/supabase/server": { adminClient: () => ({ from: () => query }) }, "@/lib/server-log": { logServerError: (...args: unknown[]) => logged.push(args) } };
    new Function("require", "module", "exports", code)((name: string) => fakes[name], module, module.exports);
    for (const answer of await Promise.all([1, 2, 3].map(() => module.exports.GET()))) {
      assert.equal(answer.status, status); assert.equal(answer.headers.get("cache-control"), "private, no-store");
      assert.deepEqual(await answer.json(), { ok: status === 200 });
    }
    assert.equal(signals.length, 1); assert.ok(signals[0] instanceof AbortSignal); assert.equal(logged.length, failure ? 1 : 0);
  }
});

test("unexpected failures leave one line, without personal data; expected refusals leave none", async () => {
  const server = loadModule("lib/supabase/server.ts", { "next/headers": {}, "@supabase/ssr": {}, "@supabase/supabase-js": {} }, {});
  const apiError = server.apiError as (e: unknown) => Response, dbError = server.dbError as (e: unknown) => void, Refusal = server.ApiError as typeof ApiError;
  let lines = await capture(() => assert.equal(apiError(Object.assign(new Error("Échec pour camille@example.test au 0696 12 34 56 avec eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc"), { code: "ETEST" })).status, 500));
  assert.equal(lines.length, 1); assert.equal(lines[0].code, "ETEST"); assert.equal(lines[0].source, "api");
  assert.equal(lines[0].message, "Échec pour [e-mail] au [numéro] avec [jeton]");
  lines = await capture(() => assert.throws(() => dbError({ code: "42P01", message: 'relation "public.absente" does not exist' }), (e: any) => e.status === 503));
  assert.deepEqual([lines.length, lines[0].code, lines[0].message], [1, "42P01", 'relation "public.absente" does not exist']);
  lines = await capture(() => {
    assert.equal(apiError(new Refusal(409, "refus")).status, 409); assert.equal(apiError(new SyntaxError("json")).status, 400);
    assert.throws(() => dbError({ code: "42501" })); assert.throws(() => dbError({ code: "P0001" }));
  });
  assert.equal(lines.length, 0);
  const { logUnexpected } = loadModule("lib/server-log.ts") as { logUnexpected: (e: unknown) => void };
  lines = await capture(() => { logUnexpected(new ApiError(503, "déjà dit")); logUnexpected(new SyntaxError("x")); logUnexpected(new TypeError("x is undefined")); logUnexpected(null); });
  assert.deepEqual(lines.map(l => l.name), ["TypeError", undefined]);
});

test("account e-mails: five tries per visitor in ten minutes, an IPv6 network counts once, unknown sources are not limited", () => {
  const module = loadModule("lib/features/auth/source-limit.ts", { "@/lib/supabase/server": { ApiError }, "node:process": { env: {} } });
  const address = module.sourceAddress as (r: Request, trusted?: boolean) => string | null, create = module.createSourceLimiter as (now: () => number) => (a: string | null) => void;
  const from = (ip: string) => new Request("https://app.test/", { headers: { "x-real-ip": ip } });
  assert.equal(address(from("203.0.113.7")), null, "the header is ignored without our own gate");
  assert.equal(address(from("203.0.113.7"), true), "203.0.113.7"); assert.equal(address(from("::ffff:203.0.113.7"), true), "203.0.113.7");
  assert.equal(address(from("2001:db8:1:2:aaaa::1"), true), "2001:db8:1:2::/64"); assert.equal(address(from("2001:db8:1:2:3:4:5:6"), true), "2001:db8:1:2::/64"); assert.equal(address(from("2001:db8::1"), true), "2001:db8:0:0::/64");
  for (const bad of ["", "inconnu", "203.0.113.7, 10.0.0.1", "fe80::1%eth0"]) assert.equal(address(from(bad), true), null);
  let now = 0; const limit = create(() => now);
  for (let i = 0; i < 5; i++) limit("a");
  assert.throws(() => limit("a"), (e: any) => e.status === 429 && /Patientez dix minutes/.test(e.message));
  limit("b"); for (let i = 0; i < 20; i++) limit(null);
  now = 600_000; limit("a");
});

test("signup and confirmation resend stop before the sign-in service, on one shared count", async () => {
  const origin = "https://app.test", env = { TRUSTED_PROXY: "1", NEXT_PUBLIC_SUPABASE_URL: "https://auth.test", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "k" };
  let calls = 0;
  const auth = { signUp: async () => { calls++; return { error: null, data: { user: { id: "u" }, session: null } }; }, resend: async () => { calls++; return { error: null }; } };
  const overrides = { "@/lib/supabase/server": { ApiError, serverClient: async () => ({ auth }) }, "@supabase/supabase-js": { createClient: () => ({ auth }) }, "node:process": { env } };
  const signup = loadModule("lib/features/auth/signup.ts", overrides, env).signupRoute as (r: Request, t?: string) => Promise<Response>;
  const send = (ip: string, transport?: string) => signup(new Request(origin + "/api/auth/signup", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Real-IP": ip },
    body: JSON.stringify({ terms_version: "2026-12-26", first_name: "Camille", last_name: "Essai", email: "c@example.test", phone: "0696123456", password: "phrase-longue-42", role: "client" }) }), transport);
  for (let i = 0; i < 5; i++) assert.equal((await send("203.0.113.7", i % 2 ? "native" : "web")).status, 201);
  const refused = await send("203.0.113.7"); assert.equal(refused.status, 429); assert.equal(refused.headers.get("retry-after"), "60"); assert.equal(calls, 5);
  assert.equal((await send("203.0.113.8")).status, 201);
  assert.match(readFileSync(path.join(ROOT, "lib/features/auth/resend-confirmation.ts"), "utf8"), /limitAccountEmails\(request\);\s+const \{ error \} = await statelessSignupClient\(\)\.auth\.resend/);
});

test("the site process logs every 5xx answer with a request number and without its parameters", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "dd-site-"));
  try {
    // A stand-in for Next.js: the wrapper alone is under test.
    mkdirSync(path.join(dir, "node_modules/next"), { recursive: true });
    writeFileSync(path.join(dir, "node_modules/next/package.json"), '{"name":"next","type":"module","exports":"./index.js"}');
    writeFileSync(path.join(dir, "node_modules/next/index.js"), `export default () => ({ prepare: async () => {}, getRequestHandler: () => async (request, response) => {
      await null; response.statusCode = request.url.startsWith("/panne") ? 500 : 200; response.end(JSON.stringify(globalThis.domdepannageRequests.getStore())); } });`);
    writeFileSync(path.join(dir, "site.mjs"), readFileSync(path.join(ROOT, "serveur/site.mjs")));
    const port = 20000 + Math.floor(Math.random() * 20000);
    const child = spawn(process.execPath, ["site.mjs"], { cwd: dir, env: { ...process.env, NEXT_PUBLIC_APP_URL: "https://app.test", PORT_ECOUTE: String(port), ADRESSE_ECOUTE: "127.0.0.1" } });
    let out = "", errors = ""; child.stderr.on("data", d => { errors += d; });
    try {
      await new Promise<void>((resolve, reject) => { child.stdout.on("data", d => { out += d; if (out.includes("Site prêt")) resolve(); }); child.once("exit", () => reject(new Error(errors))); });
      const fine = await fetch(`http://127.0.0.1:${port}/bien`); assert.match(fine.headers.get("x-request-id") ?? "", /^[0-9a-f]{8}$/); await fine.text();
      const broken = await fetch(`http://127.0.0.1:${port}/panne?token=SECRET`); const seen = await broken.json();
      for (let i = 0; i < 50 && !errors.includes("\n"); i++) await new Promise(r => setTimeout(r, 20));
      const lines = errors.trim().split("\n"); assert.equal(lines.length, 1); const line = JSON.parse(lines[0]);
      assert.deepEqual([line.route, line.status, line.request], ["GET /panne", 500, broken.headers.get("x-request-id")]); assert.deepEqual(seen, { id: line.request, route: "GET /panne" });
    } finally { child.kill(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the operations screen names the server environment, not a former host", async () => {
  const table: any = { select: () => table, eq: () => table, not: () => table, in: () => table, order: () => table, limit: async () => ({ data: [], error: null }), single: async () => ({ data: { role: "admin" }, error: null }), then: (f: any) => f({ data: [], error: null }) };
  const db = { from: () => table, rpc: async (name: string) => ({ data: name === "is_admin" ? true : null, error: null }), storage: { getBucket: async () => ({ data: { public: false }, error: null }) }, auth: { admin: { listUsers: async () => ({ error: null }) } } };
  const route = loadModule("app/api/admin/operations-status/route.ts", { "@/lib/supabase/server": { ...fakeServerHelpers({ db }), adminClient: () => db } }, { VERCEL_ENV: "production", APP_ENVIRONMENT: "recette" });
  const body = await (await (route.GET as (r: Request) => Promise<Response>)(new Request("https://app.test/api/admin/operations-status"))).json();
  assert.equal(body.environment, "recette"); assert.doesNotMatch(JSON.stringify(body), /Vercel|Supabase/);
});
