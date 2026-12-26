import { z } from "zod";
import { ApiError, assertOrigin, authenticatedClient, dbError } from "@/lib/supabase/server";
import { logUnexpected } from "@/lib/server-log";
import { validated } from "@/lib/supabase/validation";
import { REPORT_REASONS } from "@/shared/message-safety";

// Report a received message, block or unblock the person who wrote it, and what the conversation
// screen may offer. The database decides every right (20261226194001).
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const uuid = z.uuid().transform((id) => id.toLowerCase());
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("report"), message_id: uuid, reason: z.enum(REPORT_REASONS), details: z.string().trim().max(1000).regex(/^[^\u0000]*$/).default("") }).strict()
    .refine((data) => data.reason !== "other" || data.details.length >= 3),
  z.object({ action: z.literal("block"), message_id: uuid }).strict(),
  z.object({ action: z.literal("unblock"), user_id: uuid }).strict(),
]);
const reportReceipt = z.object({ ticket_id: uuid, replayed: z.boolean() }).strict();
const blockReceipt = z.object({ user_id: uuid, blocked: z.boolean() }).strict();
const state = z.object({
  writing_blocked: z.boolean(),
  reported_messages: z.array(uuid),
  authors: z.array(z.object({ user_id: uuid, can_block: z.boolean() }).strict()),
  blocked: z.array(z.object({ user_id: uuid, name: z.string(), blocked_at: z.iso.datetime({ offset: true }) }).strict()),
}).strict();
const REFUSALS = { messages: {
  "Message cannot be reported": "Ce message ne peut pas être signalé.",
  "Message already removed": "Ce message a déjà été retiré par l’équipe DomDépannage.",
  "Person cannot be blocked": "Cette personne ne peut pas être bloquée.",
} };

function failure(error: unknown) {
  logUnexpected(error);
  const status = error instanceof ApiError ? error.status : error instanceof SyntaxError ? 400 : 503;
  return Response.json(
    { error: error instanceof ApiError ? error.message : "Le signalement et le blocage sont momentanément indisponibles. Réessayez." },
    { status, headers: { ...headers, ...(status === 503 || status === 429 ? { "Retry-After": "2" } : {}) } },
  );
}

export async function GET(request: Request) {
  try {
    const query = new URL(request.url).searchParams;
    const id = uuid.safeParse(query.get("intervention_id"));
    if (query.size !== 1 || !id.success) throw new ApiError(422, "Conversation invalide.");
    const { db } = await authenticatedClient(request);
    const result = await db.rpc("conversation_safety", { p_intervention_id: id.data });
    dbError(result.error);
    return Response.json(state.parse(result.data), { headers });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    assertOrigin(request);
    if (new URL(request.url).search) throw new ApiError(422, "Paramètres inattendus.");
    const { db } = await authenticatedClient(request);
    const data = await validated(request, command);
    if (data.action === "report") {
      const result = await db.rpc("report_message", { p_message_id: data.message_id, p_reason: data.reason, p_details: data.details });
      dbError(result.error, REFUSALS);
      return Response.json(reportReceipt.parse(result.data), { headers });
    }
    const result = data.action === "block"
      ? await db.rpc("block_message_author", { p_message_id: data.message_id })
      : await db.rpc("unblock_user", { p_user_id: data.user_id });
    dbError(result.error, REFUSALS);
    const receipt = blockReceipt.parse(result.data);
    if (receipt.blocked !== (data.action === "block") || (data.action === "unblock" && receipt.user_id !== data.user_id)) throw new Error("Message block receipt mismatch");
    return Response.json(receipt, { headers });
  } catch (error) {
    return failure(error);
  }
}
