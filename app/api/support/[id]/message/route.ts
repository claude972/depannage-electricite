import { z } from "zod";
import { ApiError, adminClient, assertOrigin, authenticatedClient, dbError } from "@/lib/supabase/server";
import { logUnexpected } from "@/lib/server-log";
import { uuid, validated } from "@/lib/supabase/validation";
import { signPrivateDocument } from "@/lib/features/documents/signed-url";

// The reported message behind an assistance request, for the administration only: read it (original
// included), remove it from the conversation or put it back. The database decides every right and
// masks the message for everyone else (20261226201001).
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const reason = z.string().trim().max(500).regex(/^[^\u0000]*$/);
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("remove"), reason: reason.min(3, "Indiquez le motif du retrait (3 caractères au moins).") }).strict(),
  z.object({ action: z.literal("restore"), reason: reason.default("") }).strict(),
]);
const instant = z.iso.datetime({ offset: true });
const state = z.object({
  can_moderate: z.boolean(),
  message: z.object({
    id: uuid, intervention_id: uuid, reference: z.string(), author_name: z.string(), author_role: z.string(), created_at: instant,
    body: z.string(), photo_path: z.string().nullable(), reports: z.number().int().min(1),
    removal: z.object({ reason: z.string(), removed_at: instant, removed_by: z.string().nullable() }).strict().nullable(),
  }).strict().nullable(),
}).strict();
const REFUSALS = { messages: {
  "Message already removed": "Ce message est déjà retiré.",
  "Message not removed": "Ce message n’est pas retiré : il est déjà visible.",
} };
type Context = { params: Promise<{ id: string }> };

async function ticketId(context: Context) {
  const { id } = await context.params;
  if (!uuid.safeParse(id).success) throw new ApiError(422, "Identifiant de demande invalide.");
  return id;
}
/** The storage path stays on the server: the screen only knows whether a photo exists. */
function visible(data: unknown) {
  const { can_moderate, message } = state.parse(data);
  if (!message) return { can_moderate, message };
  const { photo_path, ...rest } = message;
  return { can_moderate, message: { ...rest, photo: photo_path !== null } };
}
function failure(error: unknown) {
  logUnexpected(error);
  const status = error instanceof ApiError ? error.status : error instanceof SyntaxError ? 400 : 503;
  return Response.json(
    { error: error instanceof ApiError ? error.message : "Le message signalé est momentanément indisponible. Réessayez.", ...(error instanceof ApiError && error.code ? { code: error.code } : {}) },
    { status, headers: { ...headers, ...(status === 503 || status === 429 ? { "Retry-After": "2" } : {}) } },
  );
}

export async function GET(request: Request, context: Context) {
  try {
    const id = await ticketId(context);
    const query = new URL(request.url).searchParams;
    const photo = query.get("photo") === "1";
    if (query.size !== (photo ? 1 : 0)) throw new ApiError(422, "Paramètres inattendus.");
    const { db } = await authenticatedClient(request);
    const result = await db.rpc("read_reported_message", { p_ticket: id });
    dbError(result.error);
    if (!photo) return Response.json(visible(result.data), { headers });
    const path = state.parse(result.data).message?.photo_path;
    if (!path) throw new ApiError(404, "Cette photo est introuvable.");
    // An assistance operator has no access to the dossier: the right was just checked above.
    return Response.json({ url: await signPrivateDocument(adminClient(), path) }, { headers });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request, context: Context) {
  try {
    assertOrigin(request);
    const id = await ticketId(context);
    if (new URL(request.url).search) throw new ApiError(422, "Paramètres inattendus.");
    const { db } = await authenticatedClient(request);
    const data = await validated(request, command);
    const result = await db.rpc("moderate_reported_message", { p_ticket: id, p_action: data.action, p_reason: data.reason });
    dbError(result.error, REFUSALS);
    const after = visible(result.data);
    if (!after.message || (after.message.removal !== null) !== (data.action === "remove")) throw new Error("Message moderation receipt mismatch");
    return Response.json(after, { headers });
  } catch (error) {
    return failure(error);
  }
}
