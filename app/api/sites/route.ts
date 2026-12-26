import { z } from "zod";
import {
  authenticatedClient,
  apiError,
  assertOrigin,
  dbError,
} from "@/lib/supabase/server";
import { uuid, validated } from "@/lib/supabase/validation";
const schema = z
  .object({
    name: z.string().trim().min(1).max(160),
    type: z.enum(["syndic", "restaurant", "office", "erp"]),
    address: z.string().trim().min(5).max(500),
    budget_cents: z.number().int().min(0).max(100000000),
    organization_id: uuid.nullish(),
    /** First site only: name of the organisation it creates. */
    organization_name: z.string().trim().min(1).max(160).refine((v) => !/[\u0000-\u001f\u007f]/.test(v)).optional(),
  })
  .strict()
  .refine((v) => !(v.organization_id && v.organization_name));
export async function GET(request: Request) {
  try {
    const { db } = await authenticatedClient(request);
    const { data, error } = await db
      .from("sites")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);
    dbError(error);
    return Response.json({ sites: data });
  } catch (error) {
    return apiError(error);
  }
}
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const { db } = await authenticatedClient(request);
    const data = await validated(request, schema);
    const site = {
      p_name: data.name,
      p_type: data.type,
      p_address: data.address,
      p_budget_cents: data.budget_cents,
    };
    const { data: result, error } = data.organization_name
      ? await db.rpc("create_first_site", { ...site, p_organization_name: data.organization_name })
      : await db.rpc("create_site", { ...site, p_organization_id: data.organization_id ?? null });
    dbError(error);
    return Response.json({ site: result }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
