import { timingSafeEqual } from "node:crypto";
import { runCollections } from "@/lib/features/artisan-dues/collection";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const secret = process.env.ARTISAN_COLLECTION_SECRET ?? "";
  const expected = Buffer.from("Bearer " + secret),
    received = Buffer.from(request.headers.get("authorization") ?? "");
  if (secret.length < 32 || expected.length !== received.length || !timingSafeEqual(expected, received))
    return new Response(null, { status: 403 });
  try {
    const result = await runCollections();
    return Response.json(result, { status: result.errors ? 503 : 200, headers: { "Cache-Control": "no-store" } });
  } catch {
    return new Response(null, { status: 503 });
  }
}
