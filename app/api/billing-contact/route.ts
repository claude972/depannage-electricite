import { z } from "zod";
import { ApiError, apiError, assertOrigin, authenticatedClient, dbError } from "@/lib/supabase/server";
import { validated } from "@/lib/supabase/validation";

// p6.7 — the client keeps its own billing name and address (migration 20261226120004). The details
// of an organisation and the company numbers stay with the finance operators.
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const NAME = "Indiquez le nom à porter sur vos factures.";
const ADDRESS = "Indiquez l’adresse complète à porter sur vos factures.";
const line = (min: number, max: number, message: string) => z.string().trim().min(min, message).max(max, message).regex(/^[^\p{Cc}]*$/u, message);
const schema = z.object({ legal_name: line(1, 160, NAME), address: line(5, 500, ADDRESS), expected_version: z.number().int().min(1).nullable() }).strict();
const contact = z.object({ legal_name: z.string(), address: z.string(), version: z.number().int().min(1), updated_at: z.string() });
const state = z.object({ contact: contact.nullable(), suggested: z.object({ legal_name: z.string().nullable(), address: z.string().nullable() }) });

function failure(error: unknown) {
  const response = apiError(error);
  for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
  return response;
}

export async function GET(request: Request) {
  try {
    const { db } = await authenticatedClient(request);
    const result = await db.rpc("read_own_billing_contact");
    dbError(result.error);
    const parsed = state.safeParse(result.data);
    if (!parsed.success) throw new ApiError(503, "Vos coordonnées de facturation n’ont pas pu être lues. Réessayez.");
    return Response.json(parsed.data, { headers });
  } catch (error) {
    return failure(error);
  }
}

export async function PUT(request: Request) {
  try {
    assertOrigin(request);
    const { db } = await authenticatedClient(request);
    const input = await validated(request, schema);
    const result = await db.rpc("set_own_billing_contact", { p_legal_name: input.legal_name, p_address: input.address, p_expected_version: input.expected_version });
    if (result.error?.code === "P0001" && result.error.message === "Billing contact revision changed")
      throw new ApiError(409, "Ces coordonnées ont changé entre-temps. Rechargez la page puis recommencez.");
    if (result.error?.code === "42501") throw new ApiError(403, "Ces coordonnées sont réservées aux comptes client.");
    dbError(result.error);
    const parsed = z.object({ contact }).safeParse(result.data);
    if (!parsed.success) throw new ApiError(503, "Vérifiez vos coordonnées de facturation avant de réessayer.");
    return Response.json(parsed.data, { headers });
  } catch (error) {
    return failure(error);
  }
}
