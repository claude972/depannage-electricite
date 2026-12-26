import { z } from "zod";
import { ApiError } from "./server";
export const uuid = z.string().uuid();
export const quoteLine = z
  .object({
    label: z.string().trim().min(1).max(160),
    quantity: z.number().int().min(1).max(1000),
    unit_price_cents: z.number().int().min(0).max(10000000),
  })
  .strict();
const GENERIC_INVALID = "Vérifiez les informations saisies.";
export async function validated<T>(
  request: Request,
  schema: z.ZodType<T>,
  invalidMessage?: string,
): Promise<T> {
  if (Number(request.headers.get("content-length") || 0) > 65536)
    throw new ApiError(413, "Le contenu envoyé est trop volumineux.");
  const raw = await request.text();
  if (raw.length > 65536)
    throw new ApiError(413, "Le contenu envoyé est trop volumineux.");
  // The library's own wording (English, with the pattern) never reaches a screen: a rule without a
  // message of its own answers with the generic sentence. Messages written in a schema are kept.
  const result = schema.safeParse(JSON.parse(raw), { error: () => GENERIC_INVALID });
  if (!result.success)
    throw new ApiError(
      422,
      invalidMessage ?? result.error.issues[0]?.message ?? GENERIC_INVALID,
    );
  return result.data;
}
