// ADM-02: a refused application keeps its sent-back status; the refusal itself is the dossier's
// `refused_at` (migration 20261226110001), no longer a reading of the notification log.
import type { SupabaseClient } from "@supabase/supabase-js";

export async function refusedApplications(admin: () => SupabaseClient, sentBack: string[]): Promise<Set<string>> {
  const refused = new Set<string>();
  if (!sentBack.length) return refused;
  try {
    const rows = await admin().from("artisan_profiles").select("user_id").in("user_id", sentBack).not("refused_at", "is", null).limit(1000);
    for (const row of (rows.error ? [] : rows.data) ?? []) if (typeof row.user_id === "string") refused.add(row.user_id);
  } catch { refused.clear(); } // Unreadable, the rows simply carry no `refused`.
  return refused;
}
