import { z } from "zod";
import { adminClient, authenticatedClient, apiError, assertOrigin, ApiError, dbError } from "@/lib/supabase/server";
import { uuid, validated } from "@/lib/supabase/validation";
import { SIRET_INVALID_MESSAGE, isValidSiret } from "@/shared/siret";
import { applicationBlockers, applicationBlockersText } from "@/shared/artisan-application";
import { requireAdministratorSession } from "@/lib/features/platform-operations/mfa";

const VAT_NOTE_MESSAGE = "La mention de TVA doit faire entre 3 et 200 caractères.";
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save_profile"), company_name: z.string().trim().max(160), siret: z.string().regex(/^(?:\d{14})?$/, SIRET_INVALID_MESSAGE), legal_status: z.string().trim().max(80), employee_count: z.number().int().min(0).max(100000), address: z.string().trim().max(500), postal_codes: z.array(z.string().regex(/^\d{5}$/)).max(100), categories: z.array(z.enum(["outage", "panel", "socket", "lighting", "diagnostic"])).max(5) }).strict(),
  z.object({ action: z.literal("submit_application") }).strict(),
  z.object({ action: z.literal("set_availability"), available: z.boolean() }).strict(),
  // donnees.13: the artisan's own VAT exemption note (null removes it); printed on its documents at 0 %.
  z.object({ action: z.literal("set_vat_exemption_note"), note: z.string().trim().min(3, VAT_NOTE_MESSAGE).max(200, VAT_NOTE_MESSAGE).regex(/^[^\p{Cc}]*$/u, VAT_NOTE_MESSAGE).nullable() }).strict(),
  z.object({ action: z.literal("set_capacity_limit"), capacity_limit: z.union([z.literal(3), z.literal(4)]).nullable(),
    expected_version: z.number().int().min(0).max(2147483647) }).strict(),
  z.object({ action: z.literal("link_credential"), document_id: uuid, kind: z.enum(["registration", "liability", "qualification", "other"]), expires_on: z.iso.date().nullable() }).strict(),
]);
const privateHeaders = { "Cache-Control": "private, no-store" };
const APPLICATION_REFUSED = "Votre candidature a été refusée par l’exploitant : elle ne peut pas être soumise à nouveau. Le motif figure dans votre dossier ; contactez l’assistance pour demander sa réouverture.";
/** ADM-02: a refusal is a fact of the dossier (artisan_profiles.refused_at, migration 20261226110001).
 *  While it stands, this route refuses a new submission. An unreadable dossier never blocks an
 *  artisan who was not refused: this is only the early, friendly check — the SQL command refuses a
 *  refused application by itself. */
async function applicationRefused(userId: string): Promise<boolean> {
  try {
    const dossier = await adminClient().from("artisan_profiles").select("refused_at").eq("user_id", userId).maybeSingle();
    return !dossier.error && Boolean((dossier.data as { refused_at?: unknown } | null)?.refused_at);
  } catch { return false; }
}
export async function GET(request: Request) {
  try {
    const { db, user } = await authenticatedClient(request);
    const target = new URL(request.url).searchParams.get("user_id") ?? user.id;
    if (!uuid.safeParse(target).success) throw new ApiError(422, "Identifiant artisan invalide.");
    const profile = await db.from("profiles").select("role").eq("id", user.id).single();
    dbError(profile.error);
    if (profile.data?.role !== "admin" && (profile.data?.role !== "artisan" || target !== user.id)) throw new ApiError(403, "Accès réservé à votre dossier artisan.");
    if (profile.data?.role === "admin") await requireAdministratorSession(db);
    const [artisan, credentials, blockers] = await Promise.all([
      db.from("artisan_profiles").select("*").eq("user_id", target).maybeSingle(),
      db.from("artisan_credentials").select("*").eq("user_id", target).order("created_at", { ascending: false }).limit(100),
      db.rpc("read_artisan_application_blockers", { p_user_id: target }),
    ]);
    dbError(artisan.error); dbError(credentials.error);
    // What still prevents the submission (artisan) or the approval (administration); see
    // shared/artisan-application.ts. Unreadable, it is null: the dossier is still shown, and the
    // database refuses an incomplete submission or approval by itself.
    const pending = blockers.error ? null : blockers.data as { submission?: unknown; approval?: unknown } | null;
    return Response.json({ artisan_profile: artisan.data, credentials: credentials.data, application_blockers: pending ? { submission: applicationBlockers(pending.submission), approval: applicationBlockers(pending.approval) } : null }, { headers: privateHeaders });
  } catch (error) { return apiError(error); }
}
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const { db, user } = await authenticatedClient(request);
    const data = await validated(request, schema);
    if (data.action === "submit_application" && await applicationRefused(user.id))
      throw new ApiError(409, APPLICATION_REFUSED);
    if (data.action === "save_profile" && data.siret && !isValidSiret(data.siret)) {
      // A number recorded before the key was checked may stay as it is; a new one must be right.
      const current = await db.from("artisan_profiles").select("siret").eq("user_id", user.id).maybeSingle();
      dbError(current.error);
      if (current.data?.siret !== data.siret) throw new ApiError(422, SIRET_INVALID_MESSAGE);
    }
    let result;
    switch (data.action) {
      case "save_profile":
        result = await db.rpc("save_artisan_profile", { p_company_name: data.company_name, p_siret: data.siret, p_legal_status: data.legal_status, p_employee_count: data.employee_count, p_address: data.address, p_postal_codes: [...new Set(data.postal_codes)], p_categories: [...new Set(data.categories)] }); break;
      case "submit_application": result = await db.rpc("submit_artisan_application"); break;
      case "set_availability": result = await db.rpc("set_artisan_availability", { p_available: data.available }); break;
      case "set_vat_exemption_note": result = await db.rpc("set_artisan_vat_exemption_note", { p_note: data.note }); break;
      case "set_capacity_limit": result = await db.rpc("set_artisan_capacity_limit", { p_limit: data.capacity_limit, p_expected_version: data.expected_version }); break;
      case "link_credential": result = await db.rpc("link_artisan_credential", { p_document_id: data.document_id, p_kind: data.kind, p_expires_on: data.expires_on }); break;
    }
    // The database enforces the refusal itself (migration 20261122170000): same answer as the early check.
    if (data.action === "submit_application" && result.error?.code === "P0001" && result.error.message === "Application refused by the operator") throw new ApiError(409, APPLICATION_REFUSED);
    if (data.action === "submit_application" && result.error?.code === "P0001" && result.error.message === "Artisan application requirements not met") {
      const missing = applicationBlockersText(applicationBlockers((result.error as { details?: unknown }).details));
      throw new ApiError(409, `Votre candidature ne peut pas encore être envoyée${missing ? ` : ${missing}` : ""}. Complétez votre dossier puis soumettez-la à nouveau.`);
    }
    dbError(result.error);
    return Response.json({ [data.action === "link_credential" ? "credential" : "artisan_profile"]: result.data }, { headers: privateHeaders });
  } catch (error) { return apiError(error); }
}
