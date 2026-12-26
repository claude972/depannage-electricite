import { z } from "zod";
import {
  ApiError,
  authenticatedClient,
  apiError,
  assertOrigin,
  dbError,
} from "@/lib/supabase/server";
import { uuid, validated } from "@/lib/supabase/validation";
const schema = z
  .object({
    intervention_id: uuid,
    rating: z.number().int().min(1).max(5),
    body: z.string().trim().max(2000),
  })
  .strict();
// The review of a dossier for the requester's side, so that the app stops offering a form already
// sent: the caller's own review, or, on a site dossier, the one left by another manager of the site
// (one review per intervention, migration 20261226110004). Nothing for any other reader.
export async function GET(request: Request) {
  try {
    const { db, user } = await authenticatedClient(request);
    const id = uuid.safeParse(new URL(request.url).searchParams.get("intervention_id"));
    if (!id.success) throw new ApiError(422, "Dossier invalide.");
    const { data, error } = await db.from("reviews").select("rating,body,created_at,author_id").eq("intervention_id", id.data).maybeSingle();
    dbError(error);
    let review: { rating: number; body: string; created_at: string } | null = null;
    if (data) {
      const requester = data.author_id === user.id ? { data: true, error: null } : await db.rpc("owns_intervention", { target: id.data });
      dbError(requester.error);
      if (requester.data === true) review = { rating: data.rating, body: data.body, created_at: data.created_at };
    }
    return Response.json({ review }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const { db } = await authenticatedClient(request);
    const data = await validated(request, schema, "Avis invalide : vérifiez la note (de 1 à 5) et le commentaire (2 000 caractères au plus).");
    const { data: review, error } = await db.rpc("submit_review", {
      p_intervention_id: data.intervention_id,
      p_rating: data.rating,
      p_body: data.body,
    });
    dbError(error, { duplicate: "Un avis a déjà été déposé pour cette intervention." });
    return Response.json({ review }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
