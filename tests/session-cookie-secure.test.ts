// The session cookie carries « Secure » in production, on the server and in the browser; plain http
// stays possible in local development.
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "./documents/harness";

const env = (NODE_ENV: string) => ({ NODE_ENV, NEXT_PUBLIC_SUPABASE_URL: "https://base.example.test", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "public" });
test("cookie de session : Secure en production, côté serveur et côté navigateur", async () => {
  for (const [mode, secure] of [["production", true], ["development", false]] as const) {
    const seen: { cookieOptions?: { secure?: boolean } }[] = [];
    const ssr = { createBrowserClient: (_u: string, _k: string, o: object) => void seen.push(o), createServerClient: (_u: string, _k: string, o: object) => void seen.push(o) };
    (loadModule("lib/supabase/client.ts", { "@supabase/ssr": ssr }, env(mode)).createClient as () => unknown)();
    await (loadModule("lib/supabase/server.ts", { "@supabase/ssr": ssr, "@supabase/supabase-js": {}, "next/headers": { cookies: async () => ({ getAll: () => [], set() {} }) } }, env(mode)).serverClient as () => Promise<unknown>)();
    assert.deepEqual(seen.map((o) => o.cookieOptions?.secure), [secure, secure]);
  }
});
