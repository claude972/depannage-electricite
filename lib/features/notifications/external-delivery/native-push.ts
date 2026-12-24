import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { hasEmptyDispatchBody } from "./dispatch-request";
import type { RpcClient } from "./worker";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const secretPattern = /^[A-Za-z0-9_-]{32,256}$/;
const token = z.string().regex(/^ExponentPushToken\[[A-Za-z0-9_-]{10,100}\]$/);
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("register"), token, platform: z.enum(["ios", "android"]) }).strict(),
  z.object({ action: z.literal("remove") }).strict(),
]);
const state = z.object({ opted_in: z.boolean(), dispatch_enabled: z.boolean(), device: z.enum(["none", "current", "other"]) }).strict();
const lease = z.union([z.object({ skipped: z.literal(true) }).strict(), z.object({ id: z.uuid(), lease_token: z.uuid(), token }).strict()]).nullable();
const ticket = z.object({ data: z.object({ status: z.enum(["ok", "error"]), details: z.object({ error: z.string().optional() }).optional() }) });
type Env = Readonly<Record<string, string | undefined>>;

export const nativePushConfigured = (env: Env) =>
  env.NOTIFICATIONS_NATIVE_PUSH_PROVIDER === "expo" && secretPattern.test(env.NOTIFICATION_DELIVERY_SECRET ?? "");
const failure = (status: number, error: string) => Response.json({ error }, { status, headers });

export async function handleNativePushEnrollment(request: Request, deps: {
  env: Env; admin(): RpcClient; authenticate(): Promise<{ actor: string; session: string }>;
}) {
  if (new URL(request.url).search) return failure(422, "Aucun paramètre attendu.");
  try {
    const identity = await deps.authenticate();
    const write = request.method === "POST";
    if (!nativePushConfigured(deps.env))
      return write ? failure(503, "Les notifications du téléphone sont indisponibles.") : Response.json({ available: false, device: "none" }, { headers });
    let input: z.infer<typeof command> | null = null;
    if (write) {
      const body = await request.text();
      try { if (body.length > 1024) throw new Error(); input = command.parse(JSON.parse(body)); }
      catch { return failure(422, "Inscription du téléphone invalide."); }
    }
    const result = await deps.admin().rpc("native_push_enrollment", {
      p_actor: identity.actor, p_session: identity.session, p_action: input?.action ?? "read",
      p_token: input?.action === "register" ? input.token : null, p_platform: input?.action === "register" ? input.platform : null,
    });
    if (result.error) return (result.error as { code?: string }).code === "42501"
      ? failure(403, "Activez d’abord les notifications dans vos préférences.") : failure(503, "Le téléphone n’a pas pu être inscrit. Réessayez.");
    const read = state.parse(result.data);
    return Response.json({ available: read.dispatch_enabled, device: read.device }, { headers });
  } catch (error) {
    return (error as { status?: unknown })?.status === 401 ? failure(401, "Connectez-vous pour gérer les notifications.") : failure(503, "Le téléphone n’a pas pu être vérifié. Réessayez.");
  }
}

/** Constant text: no dossier, amount, name or address leaves the platform. */
async function send(target: string, env: Env, fetcher: typeof fetch) {
  const response = await fetcher("https://exp.host/--/api/v2/push/send", {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
    headers: { Accept: "application/json", "Content-Type": "application/json", ...(env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` } : {}) },
    body: JSON.stringify({ to: target, title: "Une notification est disponible", body: "Ouvrez votre espace pour la consulter.", sound: "default", priority: "high", ttl: 300, channelId: "default", data: { type: "private-notice-v1" } }),
  });
  if ([400, 401, 403, 413, 429].includes(response.status)) return "failed" as const;
  if (response.status !== 200) return "uncertain" as const;
  const result = ticket.parse(await response.json()).data;
  return result.status === "ok" ? "accepted" as const : result.details?.error === "DeviceNotRegistered" ? "expired" as const : "failed" as const;
}

export async function handleNativePushDispatch(request: Request, env: Env, admin: () => RpcClient, fetcher: typeof fetch) {
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${env.NOTIFICATION_DELIVERY_SECRET ?? ""}`);
  if (!secretPattern.test(env.NOTIFICATION_DELIVERY_SECRET ?? "") || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return failure(403, "Accès refusé.");
  if (!nativePushConfigured(env)) return failure(503, "L’envoi des notifications du téléphone est indisponible.");
  if (new URL(request.url).searchParams.size || !(await hasEmptyDispatchBody(request))) return failure(422, "Aucun paramètre attendu.");
  try {
    const db = admin();
    const report = { processed: 0, accepted: 0, failed: 0, uncertain: 0, skipped: 0 };
    // Above the browser batch: an offer goes to several artisans at once. Four sends in flight at most.
    const worker = async () => {
      for (let count = 0; count < 5; count++) {
        const claimed = await db.rpc("claim_native_push", {});
        if (claimed.error) throw new Error("Push claim unavailable");
        const target = lease.parse(claimed.data);
        if (!target) return;
        report.processed++;
        if ("skipped" in target) { report.skipped++; continue; }
        const outcome = await send(target.token, env, fetcher).catch(() => "uncertain" as const);
        const saved = await db.rpc("finish_native_push", { p_id: target.id, p_lease: target.lease_token, p_outcome: outcome, p_token: target.token });
        if (saved.error || saved.data !== true) throw new Error("Push outcome unavailable");
        report[outcome === "expired" ? "failed" : outcome]++;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    return Response.json(report, { headers });
  } catch {
    return failure(503, "Le traitement n’a pas pu être vérifié.");
  }
}
