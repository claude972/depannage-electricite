import { z } from "zod";
import { ASSIGNMENT_REFUSALS } from "@/shared/assignment-refusals";
import { authenticatedClient, apiError, assertOrigin, ApiError, dbError } from "@/lib/supabase/server";
import { uuid, validated } from "@/lib/supabase/validation";
import { releaseCancelledDossierHold } from "@/lib/features/guest/card-hold";
import { FINANCIAL_FREEZE_REFUSALS } from "@/lib/features/interventions/refusals";
import { MILESTONE_ACTIONS, dossierMilestones } from "@/lib/features/interventions/milestones";
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("decline_offer"), reason: z.string().trim().max(1000) }).strict(),
  z.object({ action: z.literal("reject_quote"), quote_id: uuid, reason: z.string().trim().min(1).max(2000) }).strict(),
  z.object({ action: z.literal("save_appointment"), expected_version: z.number().int().min(0).max(2147483646), starts_at: z.iso.datetime({ offset: true }), ends_at: z.iso.datetime({ offset: true }), note: z.string().trim().max(2000) }).strict(),
  z.object({ action: z.literal("set_travel_stage"), stage: z.enum(["planned", "en_route", "on_site"]) }).strict(),
  z.object({ action: z.literal("save_report"), command_id: uuid, summary: z.string().trim().min(10).max(8000), checks: z.array(z.object({ label: z.string().trim().min(1).max(160), result: z.enum(["pass", "issue", "not_applicable"]) }).strict()).max(50), signature_name: z.string().trim().min(1, "Indiquez le nom du déclarant.").max(120), before_photo_id: uuid.nullable().optional(), after_photo_id: uuid.nullable().optional() }).strict(),
  z.object({ action: z.literal("sign_report"), report_revision: uuid, acknowledged: z.literal(true), signature_name: z.string().trim().min(2).max(120) }).strict(),
  z.object({ action: z.literal("reassign"), artisan_id: uuid.nullable(), reason: z.string().trim().min(1).max(2000) }).strict(),
  z.object({ action: z.literal("add_report_addendum"), command_id: uuid, body: z.string().trim().min(10, "Écrivez au moins quelques mots de complément.").max(4000) }).strict(),
  z.object({ action: z.literal("release_mission"), reason: z.string().trim().min(1, "Indiquez pourquoi vous ne pouvez plus assurer cette mission.").max(1000) }).strict(),
  z.object({ action: z.literal("admin_close"), reason: z.string().trim().min(1, "Indiquez le motif de la clôture.").max(2000) }).strict(),
]);
// Refusals of the exits of a dossier (release, reassignment, closure), in plain words.
const EXIT_REFUSALS: Record<string, string> = {
  "Mission can no longer be released": "Cette mission ne peut plus être rendue : le devis est accepté ou l’intervention a commencé. Contactez l’assistance.",
  "Artisan already assigned": "Cet artisan est déjà attribué au dossier.",
  "Dossier already waiting": "Le dossier est déjà en attente d’attribution.",
  ...ASSIGNMENT_REFUSALS,
  "Dossier already closed": "Ce dossier est déjà réglé ou annulé : il ne peut plus être clôturé.",
  "Payment exists for dossier": "Un paiement existe pour ce dossier : il ne peut pas être clôturé d’ici. Traitez d’abord le paiement dans Finance.",
  ...FINANCIAL_FREEZE_REFUSALS,
};
// A signed, settled or disputed report is frozen: the refusal says why, and what remains possible.
const REPORT_REFUSALS: Record<string, string> = {
  report_locked_signed: "Le client a signé ce compte rendu : il ne peut plus être modifié. Vous pouvez ajouter un complément daté.",
  report_locked_paid: "Le dossier est réglé : le compte rendu ne peut plus être modifié. Vous pouvez ajouter un complément daté.",
  report_locked_dispute: "Un litige est en cours d’examen sur ce dossier : le compte rendu et ses compléments sont gelés jusqu’à sa clôture.",
  report_addendum_unavailable: "Un complément s’ajoute à un compte rendu enregistré, une fois l’intervention terminée.",
  "Command conflict": "Ce complément a déjà été enregistré avec un autre texte. Rechargez le dossier.",
};
const APPOINTMENT_REFUSALS: Record<string, string> = {
  appointment_trip_started: "L’artisan est déjà en route : le créneau ne peut plus être modifié.",
};
const privateHeaders = { "Cache-Control": "private, no-store" };
type Context = { params: Promise<{ id: string }> };
async function checkedId(context: Context) {
  const { id } = await context.params;
  if (!uuid.safeParse(id).success) throw new ApiError(422, "Identifiant de dossier invalide.");
  return id;
}
export async function GET(request: Request, context: Context) {
  try {
    const id = await checkedId(context);
    const { db } = await authenticatedClient(request);
    // RLS determines dossier access before any dependent record is returned.
    const job = await db.from("interventions").select("id,status,artisan_id,travel_stage,report_evidence_required").eq("id", id).maybeSingle();
    dbError(job.error);
    if (!job.data) throw new ApiError(404, "Ce dossier est introuvable.");
    const [participants, appointment, report, history, lock, addenda, signed, approval] = await Promise.all([
      db.rpc("intervention_participants", { p_id: id }),
      db.from("intervention_appointments").select("*").eq("intervention_id", id).maybeSingle(),
      db.from("intervention_reports").select("*").eq("intervention_id", id).maybeSingle(),
      db.from("intervention_operation_events").select("*").eq("intervention_id", id).order("id", { ascending: false }).limit(100),
      db.rpc("intervention_report_lock", { p_id: id }),
      db.from("intervention_report_addenda").select("id,body,created_at").eq("intervention_id", id).order("created_at", { ascending: true }).limit(100),
      db.from("intervention_report_receipts").select("report_revision,signed_at,signature_name,report_snapshot").eq("intervention_id", id).order("signed_at", { ascending: false }).limit(20),
      db.rpc("artisan_quote_approval_state", { p_intervention_id: id }),
    ]);
    dbError(participants.error); dbError(appointment.error); dbError(report.error); dbError(history.error);
    dbError(lock.error); dbError(addenda.error); dbError(signed.error);
    let receipt = null;
    if (report.data?.report_revision) {
      const saved = await db.from("intervention_report_receipts")
        .select("report_revision,acknowledged_at,signed_at,signature_name")
        .eq("intervention_id", id).eq("report_revision", report.data.report_revision).maybeSingle();
      dbError(saved.error);
      receipt = saved.data;
    }
    const journal = await db.from("audit_log").select("action,detail,created_at").eq("intervention_id", id)
      .in("action", [...MILESTONE_ACTIONS]).order("id", { ascending: false }).limit(50);
    return Response.json({
      // Dates of the assignment, start and cancellation; a failed read never blocks the dossier.
      milestones: journal.error ? null : dossierMilestones(journal.data ?? [], job.data.status, job.data.artisan_id),
      participants: participants.data, appointment: appointment.data, report: report.data,
      report_evidence_required: job.data.report_evidence_required === true, report_receipt: receipt,
      // null while the report may still be rewritten; otherwise "signed", "paid" or "dispute".
      report_lock: typeof lock.data === "string" ? lock.data : null,
      report_addenda: addenda.data ?? [],
      // The text the client signed, kept with each acknowledgement (latest first).
      signed_reports: (signed.data ?? []).map(row => ({ report_revision: row.report_revision, signed_at: row.signed_at, signature_name: row.signature_name, summary: (row.report_snapshot as { summary?: unknown } | null)?.summary ?? null, checks: (row.report_snapshot as { checks?: unknown } | null)?.checks ?? [], declarant: (row.report_snapshot as { signature_name?: unknown } | null)?.signature_name ?? null })),
      // Assigned artisan only: { quote_id, state: "pending" | "rejected" } while the client's organisation has not
      // approved the current quote; null otherwise. A failed read never blocks the dossier.
      quote_approval: approval.error ? null : approval.data ?? null,
      history: history.data, history_limit: 100, travel_stage: job.data.travel_stage,
    }, { headers: privateHeaders });
  } catch (error) { return apiError(error); }
}
export async function POST(request: Request, context: Context) {
  try {
    assertOrigin(request);
    const id = await checkedId(context);
    const { db } = await authenticatedClient(request);
    const data = await validated(request, schema);
    let result;
    switch (data.action) {
      case "decline_offer": result = await db.rpc("decline_mission", { p_id: id, p_reason: data.reason }); break;
      case "reject_quote": result = await db.rpc("reject_intervention_quote", { p_id: id, p_quote_id: data.quote_id, p_reason: data.reason }); break;
      case "save_appointment": result = await db.rpc("save_intervention_appointment", { p_id: id, p_starts_at: data.starts_at, p_ends_at: data.ends_at, p_note: data.note, p_expected_version: data.expected_version }); break;
      case "set_travel_stage": result = await db.rpc("set_travel_stage", { p_id: id, p_stage: data.stage }); break;
      case "save_report": result = await db.rpc("save_intervention_report", {
        p_id: id, p_summary: data.summary, p_checks: data.checks,
        p_signature_name: data.signature_name, p_command_id: data.command_id,
        ...(data.before_photo_id !== undefined || data.after_photo_id !== undefined
          ? { p_before_photo_id: data.before_photo_id ?? null, p_after_photo_id: data.after_photo_id ?? null }
          : {}),
      }); break;
      case "sign_report": result = await db.rpc("sign_intervention_report", {
        p_id: id, p_report_revision: data.report_revision, p_acknowledged: data.acknowledged, p_signature_name: data.signature_name,
      }); break;
      case "reassign": result = await db.rpc("reassign_intervention", { p_id: id, p_artisan_id: data.artisan_id, p_reason: data.reason }); break;
      case "add_report_addendum": result = await db.rpc("add_intervention_report_addendum", { p_id: id, p_command_id: data.command_id, p_body: data.body }); break;
      case "release_mission": result = await db.rpc("release_mission", { p_id: id, p_reason: data.reason }); break;
      case "admin_close": result = await db.rpc("admin_close_intervention", { p_id: id, p_reason: data.reason }); break;
    }
    if (result.error?.code === "22023" && result.error.message === "report_photos_invalid")
      throw new ApiError(422, "Ajoutez deux photos distinctes de ce dossier, une avant et une après l’intervention.");
    if (result.error?.code === "P0001" && result.error.message === "report_revision_changed")
      throw new ApiError(409, "Le compte rendu à signer n’est plus disponible dans cette version. Actualisez-le.");
    if (result.error?.code === "P0001" && result.error.message === "artisan_mission_capacity_reached")
      throw new ApiError(409, "Cet artisan a atteint son maximum de missions actives.");
    if (data.action === "reassign" && result.error?.code === "22023")
      throw new ApiError(409, "Ce dossier ne peut plus être réaffecté : l’intervention a commencé ou le dossier est clos. Vous pouvez le clôturer avec un motif.");
    dbError(result.error, ["release_mission", "admin_close", "reassign"].includes(data.action) ? { messages: EXIT_REFUSALS }
      : data.action === "save_report" || data.action === "add_report_addendum" ? { messages: REPORT_REFUSALS }
      : data.action === "save_appointment" ? { messages: APPOINTMENT_REFUSALS } : undefined);
    // A closed dossier backed by a card hold releases the authorization at the provider, as a
    // cancellation by the client does. The closure is already recorded; the outcome is reported.
    if (data.action === "admin_close") {
      const owner = (result.data as { client_id?: unknown } | null)?.client_id;
      const card_hold = typeof owner === "string" && uuid.safeParse(owner).success ? await releaseCancelledDossierHold(owner, id) : "none";
      return Response.json({ result: result.data, success: true, ...(card_hold === "none" ? {} : { card_hold }) }, { headers: privateHeaders });
    }
    return Response.json({ result: result.data, success: true }, { headers: privateHeaders });
  } catch (error) { return apiError(error); }
}
