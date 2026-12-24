// ADM-02: a refusal has no dossier status of its own. The dossier is sent back (changes_requested)
// and the latest recorded decision carries `definitive`. Every screen that shows the status needs it.
import type { SupabaseClient } from "@supabase/supabase-js";

export async function refusedApplications(admin: () => SupabaseClient, sentBack: string[]): Promise<Set<string>> {
  const refused = new Set<string>();
  if (!sentBack.length) return refused;
  try {
    const log = await admin().from("notifications").select("recipient_id,payload,created_at").in("recipient_id", sentBack).in("kind", ["account_approved", "account_suspended"])
      .not("payload->>application_decision", "is", null).order("created_at", { ascending: false }).limit(1000);
    const seen = new Set<string>();
    for (const row of (log.error ? [] : log.data) ?? []) {
      if (typeof row.recipient_id !== "string" || seen.has(row.recipient_id)) continue;
      seen.add(row.recipient_id);
      if ((row.payload as { definitive?: unknown } | null)?.definitive === true) refused.add(row.recipient_id);
    }
  } catch { refused.clear(); } // The log is a convenience: unreadable, the rows simply carry no `refused`.
  return refused;
}
