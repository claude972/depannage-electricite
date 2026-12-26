// Account e-mails share one hourly quota for the whole platform, and the sign-in service sees every
// website request as coming from the site itself: the limit per visitor has to be applied here.
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { env } from "node:process";
import { ApiError } from "@/lib/supabase/server";

const LIMIT = 5, WINDOW_MS = 600_000, MAX_ENTRIES = 5000;

/** The visitor's address, only when our own gate wrote it (serveur/Caddyfile); an IPv6 connection
 *  owns a whole /64, so it counts as one visitor. */
export function sourceAddress(request: Request, trusted = env.TRUSTED_PROXY === "1"): string | null {
  const address = trusted ? (request.headers.get("x-real-ip") ?? "").replace(/^::ffff:(?=\d+\.)/i, "") : "";
  if (isIP(address) === 4) return address;
  if (isIP(address) !== 6 || address.includes("%")) return null;
  const [left, right] = new URL(`http://[${address}]`).hostname.slice(1, -1).split("::");
  const head = left ? left.split(":") : [], tail = right ? right.split(":") : [];
  const full = right === undefined ? head : [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail];
  return `${full.slice(0, 4).join(":")}::/64`;
}

/** In memory: the site runs in a single container. Only a hash of the address is kept. */
export function createSourceLimiter(now = Date.now) {
  const entries = new Map<string, { count: number; until: number }>();
  return (address: string | null) => {
    if (!address) return;
    const time = now(), key = createHash("sha256").update(address).digest("hex");
    for (const [k, entry] of entries) if (entry.until <= time) entries.delete(k);
    const entry = entries.get(key);
    if (entry && entry.count >= LIMIT) throw new ApiError(429, "Trop de tentatives depuis cette connexion. Patientez dix minutes avant de réessayer.");
    if (entry) { entry.count += 1; return; }
    if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value!);
    entries.set(key, { count: 1, until: time + WINDOW_MS });
  };
}
const limiter = createSourceLimiter();
export const limitAccountEmails = (request: Request) => limiter(sourceAddress(request));
