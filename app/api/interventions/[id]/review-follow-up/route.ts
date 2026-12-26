// Read-only follow-up of the review of a dossier, for ITS artisan (p6.5). The database function
// refuses anyone else (42501): this route decides no right itself.
import { authenticatedClient, apiError, ApiError, dbError } from "@/lib/supabase/server";
import { uuid } from "@/lib/supabase/validation";
import { reviewFollowUpSchema } from "@/shared/review-follow-up";
export const dynamic = "force-dynamic";
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    if (!uuid.safeParse(id).success) throw new ApiError(422, "Identifiant de dossier invalide.");
    const { db } = await authenticatedClient(request);
    const result = await db.rpc("artisan_review_follow_up", { p_intervention_id: id });
    dbError(result.error);
    const parsed = reviewFollowUpSchema.safeParse(result.data);
    if (!parsed.success) throw new ApiError(503, "Le suivi de l’avis n’a pas pu être vérifié. Réessayez.");
    return Response.json(parsed.data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiError(error); }
}
