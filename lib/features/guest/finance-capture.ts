// paiement.4 — Finance: finished card-hold dossiers still not settled, and the operator capture.
// The capture is closed unless the server setting GUEST_SETTLEMENT_FINANCE_CAPTURE is "true": charging
// without the customer's own action needs the owner's decision and a mention in the terms of sale.
import { env } from "node:process";
import { z } from "zod";
import { ApiError, authenticatedClient, adminClient, assertOrigin, dbError } from "@/lib/supabase/server";
import { uuid } from "@/lib/supabase/validation";
import { platformMfaRefusal, platformWriteError } from "@/lib/features/platform-operations/mfa";
import { settlementConfigured, settlementProvider, qualifiedAccount, settlementLedger, executeSettlement } from "./settlement-provider";

const HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const pending = z.array(z.object({
  intervention_id: uuid, completed_at: z.string(), authorized_at: z.string().nullable(),
  settlement_status: z.enum(["processing", "captured_transfer_pending", "paid", "needs_review"]).nullable(),
}).strict()).max(100);
const unknown = () => new ApiError(503, "Le règlement doit être vérifié. Réessayez.");
export const financeHoldCaptureOpen = (values: Record<string, string | undefined> = env) => values.GUEST_SETTLEMENT_FINANCE_CAPTURE === "true";
export const FINANCE_CAPTURE_CLOSED = "L’encaissement d’une empreinte par l’administration est fermé par réglage. Rien n’a été débité : seul le client peut valider ce règlement.";
function failure(error: unknown) {
  const status = error instanceof ApiError ? error.status : 503;
  return Response.json(platformMfaRefusal(error) ?? { error: error instanceof ApiError ? error.message : "Le règlement doit être vérifié. Réessayez." }, { status, headers: { ...HEADERS, ...(status === 503 ? { "Retry-After": "2" } : {}) } });
}

/** GET — finished card-hold dossiers not settled yet (finance_read), oldest authorization first. */
export async function pendingHoldSettlements(request: Request) {
  try {
    const { db } = await authenticatedClient(request);
    const r = await db.rpc("finance_pending_hold_settlements");
    dbError(r.error);
    const rows = pending.safeParse(r.data);
    if (!rows.success) throw unknown();
    return Response.json({ capture_open: financeHoldCaptureOpen() && settlementConfigured(), settlements: rows.data }, { headers: HEADERS });
  } catch (error) { return failure(error); }
}

/** POST — capture one hold on behalf of Finance (finance_write + second factor + server setting). */
export async function financeHoldCapture(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertOrigin(request);
    const { db } = await authenticatedClient(request);
    const id = (await context.params).id.toLowerCase();
    if (!uuid.safeParse(id).success) throw new ApiError(404, "Dossier introuvable.");
    // Setting and configuration are checked BEFORE any authorization, audit or ledger write.
    if (!financeHoldCaptureOpen()) throw new ApiError(409, FINANCE_CAPTURE_CLOSED);
    if (!settlementConfigured()) throw new ApiError(503, "Le règlement par empreinte n’est pas encore configuré.");
    const p = settlementProvider();
    const authorized = await db.rpc("authorize_finance_hold_capture", { p_intervention_id: id });
    if (authorized.error?.code === "P0001" && authorized.error.message === "Hold settlement is not pending")
      throw new ApiError(409, "Ce dossier n’a pas d’empreinte à encaisser : il n’est pas terminé, ou il est déjà réglé.");
    platformWriteError(authorized.error);
    const actor = authorized.data;
    if (!uuid.safeParse(actor).success) throw unknown();
    const admin = adminClient();
    const source = await admin.rpc("guest_settlement_source", { p_job: id, p_actor: actor }); dbError(source.error);
    const s = source.data;
    if (!s || s.actor_id !== actor || s.intervention_id !== id || typeof s.account_id !== "string" || typeof s.artisan_id !== "string") throw unknown();
    if (s.reason != null) throw new ApiError(409, "Le dossier, ses avenants ou son empreinte ne permettent pas ce règlement. Rien n’a été débité.");
    if (!Number.isSafeInteger(s.amount_cents) || s.amount_cents - Math.round(s.amount_cents * p.fee / 10000) <= 0) throw new ApiError(503, "La commission doit permettre un versement positif avant règlement.");
    if (!await qualifiedAccount(p, s.account_id, s.artisan_id)) throw new ApiError(409, "Le compte de règlement de l’artisan doit être validé avant capture. Rien n’a été débité.");
    const begun = await admin.rpc("begin_guest_settlement_for", { p_intervention_id: id, p_actor: actor }); dbError(begun.error);
    if (!uuid.safeParse(begun.data).success) throw unknown();
    await executeSettlement(admin, await settlementLedger(admin, begun.data, actor), p);
    const after = await settlementLedger(admin, begun.data, actor);
    return Response.json({ status: after.status, message: after.status === "paid" ? "L’empreinte est encaissée et l’artisan est réglé." : "L’encaissement est en cours ou à vérifier : consultez le dossier avant toute nouvelle action." }, { headers: HEADERS });
  } catch (error) { return failure(error); }
}
