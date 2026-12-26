import { z } from "zod";
import { authenticatedClient, apiError, ApiError, dbError } from "@/lib/supabase/server";
import { uuid } from "@/lib/supabase/validation";
import { requireAdministratorSession } from "@/lib/features/platform-operations/mfa";

// Members (name, role) or sites (name, type, address) of ONE client organisation, for the
// administration only: read under the administrator's own row rules, one bounded page at a time.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const LIMIT = 25;
const query = z.object({ part: z.enum(["members", "sites"]), offset: z.string().regex(/^(?:0|[1-9]\d{0,5})$/).transform(Number) }).strict();

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    if (!uuid.safeParse(id).success) throw new ApiError(422, "Organisation invalide.");
    const { db, user } = await authenticatedClient(request);
    const actor = await db.from("profiles").select("role").eq("id", user.id).single();
    dbError(actor.error);
    if (actor.data?.role !== "admin") throw new ApiError(403, "Accès réservé à l’administration.");
    await requireAdministratorSession(db);
    const params = new URL(request.url).searchParams;
    const parsed = query.safeParse({ offset: "0", ...Object.fromEntries(params) });
    if (!parsed.success || new Set(params.keys()).size !== params.size) throw new ApiError(422, "Page demandée invalide.");
    const { part, offset } = parsed.data;
    const organization = await db.from("organizations").select("id").eq("id", id).maybeSingle();
    dbError(organization.error);
    if (!organization.data) throw new ApiError(404, "Cette organisation est introuvable.");
    const page = (total: number | null, rows: number) => {
      if (total === null) throw new ApiError(503, "Le comptage est momentanément indisponible. Réessayez.");
      const more = offset + rows < total && rows > 0;
      return { limit: LIMIT, total, has_more: more, next_cursor: more ? String(offset + rows) : null };
    };
    // The total is read apart: a page past the end still tells how many rows exist.
    if (part === "sites") {
      const [rows, total] = await Promise.all([
        db.from("sites").select("id,name,type,address,archived_at").eq("organization_id", id).order("name").order("id").range(offset, offset + LIMIT - 1),
        db.from("sites").select("id", { count: "exact", head: true }).eq("organization_id", id),
      ]);
      dbError(rows.error); dbError(total.error);
      const items = rows.data ?? [];
      return Response.json({ part, items, page: page(total.count, items.length) }, { headers });
    }
    const [members, total] = await Promise.all([
      db.from("organization_members").select("user_id,role").eq("organization_id", id).order("role").order("user_id").range(offset, offset + LIMIT - 1),
      db.from("organization_members").select("user_id", { count: "exact", head: true }).eq("organization_id", id),
    ]);
    dbError(members.error); dbError(total.error);
    const rows = members.data ?? [];
    const names = rows.length ? await db.from("profiles").select("id,full_name").in("id", rows.map((row) => row.user_id)) : { data: [], error: null };
    dbError(names.error);
    const byId = new Map((names.data ?? []).map((row) => [row.id, row.full_name]));
    const items = rows.map((row) => ({ user_id: row.user_id, role: row.role, full_name: byId.get(row.user_id) || null }));
    return Response.json({ part, items, page: page(total.count, items.length) }, { headers });
  } catch (error) {
    const response = apiError(error); response.headers.set("Cache-Control", "private, no-store"); return response;
  }
}
