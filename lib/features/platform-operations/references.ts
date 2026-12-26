// p6.o4 — which dossier, which client, which artisan behind a payment or a review. Read with the
// service client AFTER the scope check of the calling route (a finance or moderation operator has no
// right of its own on dossiers and accounts). Only the identifier and the names are added. It is a
// convenience: when it cannot be read, the rows come without names.
import { adminClient } from "@/lib/supabase/server";

type Row = { payment_id?: string | null; intervention_id?: string | null };

export async function withDossierNames<T extends Row>(rows: T[]): Promise<T[]> {
  try {
    const admin = adminClient();
    const byPayment = new Map<string, string>();
    const unknown = [...new Set(rows.filter((r) => !r.intervention_id && r.payment_id).map((r) => r.payment_id as string))];
    if (unknown.length) {
      const payments = await admin.from("payments").select("id,quotes(intervention_id)").in("id", unknown).limit(unknown.length);
      if (payments.error) return rows;
      for (const p of (payments.data ?? []) as unknown as { id: string; quotes: { intervention_id: string } | { intervention_id: string }[] | null }[]) {
        const quote = Array.isArray(p.quotes) ? p.quotes[0] : p.quotes;
        if (quote?.intervention_id) byPayment.set(p.id, quote.intervention_id);
      }
    }
    const dossierOf = (r: Row) => r.intervention_id ?? (r.payment_id ? byPayment.get(r.payment_id) : undefined);
    const ids = [...new Set(rows.map(dossierOf).filter((id): id is string => Boolean(id)))];
    if (!ids.length) return rows;
    const dossiers = await admin.from("interventions").select("id,client_id,artisan_id").in("id", ids).limit(ids.length);
    if (dossiers.error) return rows;
    const parties = new Map(((dossiers.data ?? []) as { id: string; client_id: string | null; artisan_id: string | null }[]).map((d) => [d.id, d]));
    const people = [...new Set([...parties.values()].flatMap((d) => [d.client_id, d.artisan_id]).filter((id): id is string => Boolean(id)))];
    const profiles = people.length ? await admin.from("profiles").select("id,full_name").in("id", people).limit(people.length) : { data: [], error: null };
    const names = new Map(((profiles.error ? [] : profiles.data) ?? []).map((p) => [p.id as string, (p.full_name as string | null)?.trim() || null]));
    return rows.map((r) => {
      const id = dossierOf(r);
      const d = id ? parties.get(id) : undefined;
      if (!id || !d) return r;
      return { ...r, intervention_id: id, client_id: d.client_id, client_name: d.client_id ? names.get(d.client_id) ?? null : null, artisan_id: d.artisan_id, artisan_name: d.artisan_id ? names.get(d.artisan_id) ?? null : null };
    });
  } catch {
    return rows;
  }
}
