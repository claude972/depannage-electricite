// Corps de requête bornés, budget par visiteur et CSP (securite.1, securite.4, securite.5).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { boundedText } from "../lib/shared/bounded-text";
import { visitorBudget, visitorNetwork } from "../lib/shared/visitor-budget";
import { contentSecurityPolicy } from "../lib/security-headers";

const post = (body: BodyInit | null, headers: Record<string, string> = {}) => new Request("https://site-qa.invalid/api", { method: "POST", body, headers, duplex: "half" } as RequestInit);

test("corps : lu par morceaux, abandonné dès la limite même sans Content-Length", async () => {
  assert.equal(await boundedText(post("é".repeat(5)), 10), "é".repeat(5));
  assert.equal(await boundedText(post("é".repeat(5) + "a"), 10), null, "bytes, not characters");
  assert.equal(await boundedText(post(null), 10), "");
  assert.equal(await boundedText(post("a", { "content-length": "11" }), 10), null);
  let sent = 0, cancelled = false;
  const endless = new ReadableStream({ pull(c) { sent++; c.enqueue(new Uint8Array(1000)); }, cancel() { cancelled = true; } });
  assert.equal(await boundedText(post(endless), 5000), null);
  assert.ok(cancelled && sent < 20, `stopped after ${sent} chunks`);
  const euro = new TextEncoder().encode("€");
  const split = new ReadableStream({ start(c) { c.enqueue(euro.slice(0, 1)); c.enqueue(euro.slice(1)); c.close(); } });
  assert.equal(await boundedText(post(split), 10), "€", "a character cut between two chunks");
});

test("porte : 1 Mo partout, 6 Mo pour les seules routes de fichiers et l’API", () => {
  for (const file of ["serveur/Caddyfile", "serveur/local/Caddyfile"]) {
    const caddy = readFileSync(file, "utf8");
    assert.deepEqual([...caddy.matchAll(/max_size (\S+)/g)].map((x) => x[1]), ["6MB", "1MB", "6MB"], file);
    const paths = (name: string) => new RegExp(`@${name} (?:not )?path (.+)`).exec(caddy)?.[1];
    assert.equal(paths("fichiers"), "/api/documents /api/sites/*/documents", file);
    assert.equal(paths("reste"), paths("fichiers"), `${file}: exclusive filters`);
  }
});

test("budget par visiteur : 3 par seconde, 60 par minute, un autre visiteur n’est pas touché", () => {
  const before = process.env.TRUSTED_PROXY;
  let now = 0;
  const from = (ip: string) => new Request("https://site-qa.invalid/", { headers: { "x-real-ip": ip } });
  try {
    process.env.TRUSTED_PROXY = "1";
    const allowed = visitorBudget({ now: () => now, maxVisitors: 2 });
    assert.deepEqual([1, 2, 3, 4].map(() => allowed(from("192.0.2.1"))), [true, true, true, false]);
    assert.equal(allowed(from("192.0.2.2")), true);
    let accepted = 3;
    for (let second = 1; second < 60; second++) { now = second * 1000; for (let i = 0; i < 3; i++) if (allowed(from("192.0.2.1"))) accepted++; }
    assert.equal(accepted, 60);
    now = 60_000;
    assert.equal(allowed(from("192.0.2.1")), true, "new minute");
    // Bounded memory: the visitor unseen for the longest time is forgotten first.
    allowed(from("192.0.2.3")); allowed(from("192.0.2.4"));
    assert.deepEqual([1, 2, 3, 4].map(() => allowed(from("192.0.2.1"))), [true, true, true, false]);
    // IPv6: the whole /64 of a line is one visitor, however the address is written.
    now = 120_000;
    assert.deepEqual(["2001:db8:1:2::1", "2001:DB8:1:2:a:b:c:d", "2001:0db8:0001:0002::ffff", "2001:db8:1:2::2"].map((ip) => allowed(from(ip))), [true, true, true, false]);
    assert.equal(allowed(from("2001:db8:1:3::1")), true, "another /64");
    assert.deepEqual([visitorNetwork("::ffff:192.0.2.9"), visitorNetwork("192.0.2.9"), visitorNetwork("::1"), visitorNetwork("2001:db8::")], ["192.0.2.9", "192.0.2.9", "0:0:0:0::/64", "2001:db8:0:0::/64"]);
    // Without our gate the header is forgeable: ignored.
    delete process.env.TRUSTED_PROXY;
    assert.deepEqual([1, 2, 3, 4].map(() => allowed(from("192.0.2.1"))), [true, true, true, true]);
  } finally { if (before === undefined) delete process.env.TRUSTED_PROXY; else process.env.TRUSTED_PROXY = before; }
});

test("CSP : une seule API et la carte ; valeurs larges en développement ou sans adresse", () => {
  const strict = contentSecurityPolicy("https://api-qa.invalid/", false);
  assert.match(strict, /connect-src 'self' https:\/\/api-qa\.invalid wss:\/\/api-qa\.invalid;/);
  assert.match(strict, /img-src 'self' data: blob: https:\/\/api-qa\.invalid https:\/\/tile\.openstreetmap\.org;/);
  assert.doesNotMatch(strict, /https:[; ]|unsafe-eval/);
  assert.match(contentSecurityPolicy(undefined, false), /connect-src 'self' https: wss:;/);
  assert.match(contentSecurityPolicy("https://api-qa.invalid", true), /'unsafe-eval'.*connect-src 'self' https: wss: ws: http:;/);
  // The only outside origin that the pages load images from.
  for (const file of ["shared/booking-map.tsx", "components/features/tracking/model.ts"]) assert.match(readFileSync(file, "utf8"), /https:\/\/tile\.openstreetmap\.org/, file);
});
