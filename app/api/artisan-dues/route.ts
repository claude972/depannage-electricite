import { z } from "zod";
import { ApiError, adminClient, assertOrigin, authenticatedClient, dbError } from "@/lib/supabase/server";
import { boundedText } from "@/lib/shared/bounded-text";
import { requireScope } from "@/lib/features/platform-operations/http";
import { platformMfaRequiredError } from "@/lib/features/platform-operations/mfa";
import { activeMandate, collect, setup, sepaFee } from "@/lib/features/artisan-dues/collection";
import { stripePaymentMode } from "@/lib/features/payments/configuration";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const payload = z.union([
  z.object({ action: z.literal("setup"), sepa_fee_cents: z.number().int().min(0).max(9999).optional() }).strict(),
  z.object({ action: z.enum(["confirm", "dispute"]), intervention_id: z.uuid() }).strict(),
  z.object({ action: z.enum(["approve", "cancel"]), id: z.uuid(), reason: z.string().trim().min(3).max(500) }).strict(),
  z.object({ action: z.literal("collect"), id: z.uuid() }).strict(),
]);
const denied = () => new ApiError(403, "Cette opération n’est pas autorisée.");
const invalid = () => new ApiError(422, "Vérifiez la demande et le dossier sélectionné.");
const json = (data: unknown) => Response.json(data, { headers });
async function handle(request: Request, write: boolean) {
  try {
    assertOrigin(request);
    const { db, user } = await authenticatedClient(request);
    const profile = await db.from("profiles").select("role").eq("id", user.id).single();
    dbError(profile.error);
    const role = profile.data?.role;
    if (role === "admin") {
      const access = await requireScope(db, write ? "finance_write" : "finance_read");
      if (!access.mfa.verified) throw platformMfaRequiredError();
    } else if (role !== "client" && role !== "artisan") throw denied();
    const params = new URL(request.url).searchParams;
    const job = params.get("intervention_id");
    if (!write && params.size === 1 && params.get("invoice") === "1") {
      if (role !== "admin") throw denied();
      const stripeMode = stripePaymentMode(process.env);
      if (!stripeMode) return json({ payments: [] });
      const paid = await adminClient()
        .from("artisan_dues")
        .select("payment_id,intervention_id,amount_cents,paid_at")
        .eq("live", stripeMode === "live")
        .eq("kind", "cash_commission")
        .eq("status", "paid")
        .order("paid_at", { ascending: false })
        .limit(250);
      dbError(paid.error);
      return json({ payments: paid.data });
    }
    if (params.size && (write || params.size !== 1 || !z.uuid().safeParse(job).success)) throw invalid();
    const service = adminClient();
    if (!write) {
      if (role === "client") {
        if (!job) throw invalid();
        const own = await db.from("interventions").select("id").eq("id", job).eq("client_id", user.id).maybeSingle();
        dbError(own.error);
        if (!own.data) throw denied();
      }
      const stripeMode = stripePaymentMode(process.env);
      const active =
        role === "artisan" && stripeMode !== null ? await activeMandate(user.id, stripeMode === "live") : null;
      let list = service
        .from("artisan_dues")
        .select(
          "id,intervention_id,artisan_id,kind,amount_cents,sepa_fee_cents,status,created_at,paid_at,cash_disputed_by_client",
        );
      if (job) list = list.eq("intervention_id", job);
      if (role === "artisan") list = list.eq("artisan_id", user.id);
      if (role === "client") list = list.eq("kind", "cash_commission");
      if (stripeMode) list = list.eq("live", stripeMode === "live");
      const result = await list.order("created_at", { ascending: false }).limit(250);
      dbError(result.error);
      return json({
        role,
        mandate_active: !!active,
        sepa_fee_cents: role === "artisan" ? (active?.sepa_fee_cents ?? sepaFee()) : null,
        dues: role === "client" ? result.data?.map(({ sepa_fee_cents, ...row }) => row) : result.data,
      });
    }
    const raw = await boundedText(request, 4096);
    if (!raw) throw invalid();
    const cmd = payload.safeParse(JSON.parse(raw));
    if (!cmd.success) throw invalid();
    const body = cmd.data;
    if (body.action === "setup") {
      if (role !== "artisan" || !user.email_confirmed_at || !user.email) throw denied();
      return json(await setup(user.id, user.email, body.sepa_fee_cents));
    }
    if ("intervention_id" in body) {
      if (role !== "client") throw denied();
      const r = await db.rpc("respond_cash_commission", {
        p_intervention_id: body.intervention_id,
        p_confirm: body.action === "confirm",
      });
      dbError(r.error);
    } else if (body.action === "collect") {
      if (role === "client") throw denied();
      await collect(body.id, role === "artisan" ? user.id : null, true);
    } else {
      if (role !== "admin") throw denied();
      const row = await service
        .from("artisan_dues")
        .select("intervention_id")
        .eq("id", body.id)
        .eq("kind", "cash_commission")
        .maybeSingle();
      dbError(row.error);
      if (!row.data) throw invalid();
      const r = await db.rpc("resolve_cash_commission", {
        p_intervention_id: row.data.intervention_id,
        p_confirm: body.action === "approve",
        p_reason: body.reason,
      });
      dbError(r.error);
    }
    return json({ ok: true });
  } catch (e) {
    const error =
      e instanceof ApiError
        ? e
        : e instanceof SyntaxError
          ? invalid()
          : new ApiError(503, "Impossible de vérifier l’opération. Actualisez le suivi avant de réessayer.");
    return Response.json(
      { error: error.message, ...(error.code ? { code: error.code } : {}) },
      { status: error.status, headers },
    );
  }
}
export const GET = (request: Request) => handle(request, false);
export const POST = (request: Request) => handle(request, true);
