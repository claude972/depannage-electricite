import { taxRateSchema } from "@/lib/tax-rates";
import { z } from "zod";
import { calculateQuote } from "@/lib/domain";
import {
  authenticatedClient,
  apiError,
  assertOrigin,
  ApiError,
  dbError,
} from "@/lib/supabase/server";
import { quoteLine, uuid, validated } from "@/lib/supabase/validation";
import { releaseCancelledDossierHold } from "@/lib/features/guest/card-hold";
const schema = z
  .object({
    action: z.enum([
      "accept_mission",
      "send_quote",
      "accept_quote",
      "start",
      "complete",
      "cancel",
    ]),
    quote_id: uuid.optional(),
    lines: z.array(quoteLine).min(1).max(30).optional(),
    tax_rate: taxRateSchema
      .optional(),
  })
  .strict();
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertOrigin(request);
    const { db } = await authenticatedClient(request);
    const { id } = await context.params;
    if (!uuid.safeParse(id).success)
      throw new ApiError(422, "Identifiant de dossier invalide.");
    const data = await validated(request, schema);
    if (data.action === "accept_quote" && !data.quote_id)
      throw new ApiError(422, "Ouvrez la version exacte du devis avant de l’accepter.");
    if (data.action !== "accept_quote" && data.quote_id)
      throw new ApiError(422, "La référence du devis ne concerne que son acceptation.");
    if (data.action === "send_quote") {
      if (!data.lines || data.tax_rate === undefined)
        throw new ApiError(
          422,
          "Renseignez les lignes et le taux de TVA applicable.",
        );
      try {
        calculateQuote(data.lines, data.tax_rate);
      } catch {
        throw new ApiError(422, "Vérifiez les montants du devis.");
      }
    }
    const { data: result, error } = await db.rpc("intervention_action", {
      p_id: id,
      p_action: data.action,
      p_lines: data.lines ?? null,
      p_tax_rate: data.tax_rate ?? null,
      p_quote_id: data.quote_id ?? null,
    });
    if (error?.code === "P0001" && error.message === "report_photos_required")
      throw new ApiError(409, "Enregistrez le compte rendu avec les photos avant et après pour terminer l’intervention.");
    if (error?.code === "P0001" && error.message === "amendment_pending")
      throw new ApiError(409, "Un avenant attend encore la décision du client. Attendez sa réponse, ou retirez l’avenant, avant de terminer l’intervention.");
    // Two artisans on the same offer: the second one is told what happened, not « no access ».
    if (data.action === "accept_mission" && error?.code === "42501")
      throw new ApiError(403, "Cette mission n’est plus disponible : un autre artisan l’a peut-être déjà acceptée, ou vous avez atteint votre nombre maximum de missions en cours.");
    // CLI-07: an expired quote is refused with its real reason, not a generic « state changed ».
    if (error?.code === "P0001" && error.message === "Quote validity expired")
      throw new ApiError(409, "Ce devis ne peut plus être accepté : sa validité est dépassée. L’artisan peut en envoyer une nouvelle version.");
    dbError(error);
    // FIN-04: a cancelled dossier backed by a card hold releases the authorization at the provider.
    // The cancellation is already recorded; the outcome is reported honestly, never assumed.
    if (data.action === "cancel") {
      const owner = (result as { client_id?: unknown } | null)?.client_id;
      const card_hold = typeof owner === "string" && uuid.safeParse(owner).success ? await releaseCancelledDossierHold(owner, id) : "none";
      return Response.json(card_hold === "none" ? { intervention: result } : { intervention: result, card_hold });
    }
    return Response.json({ intervention: result });
  } catch (error) {
    return apiError(error);
  }
}
