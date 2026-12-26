import { z } from "zod";
import { TextDecoder } from "node:util";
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
/**
 * Same bounded reading as lib/shared/bounded-text.ts, kept in this file on purpose: many route tests
 * compile it alone, with « ./server » as its only local import.
 */
async function bodyWithin(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get("content-length") || 0) > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader(), decoder = new TextDecoder();
  let text = "", size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) return text + decoder.decode();
      size += part.value.byteLength;
      if (size > max) return null;
      text += decoder.decode(part.value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
export async function validated<T>(
  request: Request,
  schema: z.ZodType<T>,
  invalidMessage?: string,
): Promise<T> {
  const raw = await bodyWithin(request, 65536);
  if (raw === null)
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
