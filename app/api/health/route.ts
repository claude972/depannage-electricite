// Public health address: the site answers and the database can be read. No detail, no session.
// The container's own check stays on /legal: a database outage must not restart the site.
import { adminClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/server-log";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function databaseAnswers() {
  try {
    const { error } = await adminClient().from("profiles").select("id", { head: true }).limit(1).abortSignal(AbortSignal.timeout(2000));
    if (error) logServerError("health", error);
    return !error;
  } catch (error) { logServerError("health", error); return false; }
}
// One database read every two seconds at most, however often the address is called.
let last: { at: number; answer: Promise<boolean> } | undefined;
export async function GET() {
  if (!last || Date.now() - last.at > 2000) last = { at: Date.now(), answer: databaseAnswers() };
  const ok = await last.answer;
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: { "Cache-Control": "private, no-store" } });
}
