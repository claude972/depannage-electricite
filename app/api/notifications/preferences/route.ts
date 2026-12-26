import { adminClient, authenticatedClient, apiError, ApiError, assertOrigin, dbError } from "@/lib/supabase/server";
import { validated } from "@/lib/supabase/validation";
import { preferencesSchema } from "@/lib/features/notifications/schemas";
import { kindsForRole, preferenceLabel } from "@/lib/features/notifications/kinds";
import { AVAILABLE_NOTE, CHANNELS_NOTE, detectChannels } from "@/lib/features/notifications/channels";
import { resendConfiguration } from "@/lib/features/notifications/external-delivery/resend";
import { smtpNotificationConfiguration } from "@/lib/features/notifications/external-delivery/smtp";
import { webPushConfiguration } from "@/lib/features/notifications/external-delivery/web-push";
// Preferences are the recipient's own row (version 0 = not yet saved). Reading them never sends.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const privateHeaders = { "Cache-Control": "private, no-store" };
const defaults = { muted_kinds: [], email_enabled: false, sms_enabled: false, push_enabled: false, version: 0 };
function failed(error: unknown) { const response = apiError(error); response.headers.set("Cache-Control", "private, no-store"); return response; }
type Db = Awaited<ReturnType<typeof authenticatedClient>>["db"];
/** Caller's own role (RLS), read server-side. Unreadable ⇒ null ⇒ the unfiltered list (display only). */
async function roleOf(db: Db, userId: string): Promise<string | null> {
  const row = await db.from("profiles").select("role").eq("id", userId).maybeSingle();
  return !row.error && typeof row.data?.role === "string" ? row.data.role : null;
}
async function view(preferences: unknown, emailVerified: boolean, pushEligible: boolean, origin: string, role: string | null) {
  const channels = detectChannels();
  const emailConfigured = resendConfiguration(process.env) !== null || smtpNotificationConfiguration(process.env) !== null;
  const pushConfigured = webPushConfiguration(process.env)?.origin === origin;
  if (emailConfigured) channels.reasons.email = emailVerified ? "L’envoi des notifications e-mail est désactivé." : "Confirmez votre adresse e-mail pour recevoir des notifications.";
  if (pushConfigured) channels.reasons.push = "Les notifications du navigateur sont indisponibles pour le moment.";
  if ((emailConfigured && emailVerified) || (pushConfigured && pushEligible)) {
    try {
      const gate = await adminClient().rpc("external_notification_dispatch_enabled");
      if (!gate.error && gate.data === true) {
        if (emailConfigured && emailVerified) {
          channels.email = "available";
          channels.reasons.email = "Les notifications e-mail peuvent être activées dans vos préférences.";
        }
        if (pushConfigured && pushEligible) {
          channels.push = "available";
          channels.reasons.push = "Choisissez le navigateur destinataire dans vos préférences.";
        }
      }
    } catch {
      // Preferences and in-app notifications still work when external readiness is unknown.
    }
  }
  return { preferences, kinds: kindsForRole(role).map((kind) => ({ kind, label: preferenceLabel(kind) })), channels, channels_note: channels.email === "available" || channels.push === "available" ? AVAILABLE_NOTE : CHANNELS_NOTE };
}
export async function GET(request: Request) {
  try {
    const { db, user } = await authenticatedClient(request);
    if (new URL(request.url).searchParams.size) throw new ApiError(422, "Aucun paramètre n’est attendu.");
    const row = await db.from("notification_preferences").select("user_id,muted_kinds,email_enabled,sms_enabled,push_enabled,version,updated_at").eq("user_id", user.id).maybeSingle();
    dbError(row.error);
    return Response.json(await view(row.data ?? { user_id: user.id, ...defaults }, Boolean(user.email && user.email_confirmed_at), !user.is_anonymous, new URL(request.url).origin, await roleOf(db, user.id)), { headers: privateHeaders });
  } catch (error) { return failed(error); }
}
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const { db, user } = await authenticatedClient(request);
    if (new URL(request.url).searchParams.size) throw new ApiError(422, "Aucun paramètre n’est attendu.");
    const data = await validated(request, preferencesSchema);
    const result = await db.rpc("save_notification_preferences", {
      p_muted_kinds: [...new Set(data.muted_kinds)], p_email: data.email_enabled, p_sms: data.sms_enabled, p_push: data.push_enabled, p_expected_version: data.expected_version,
    });
    dbError(result.error);
    const saved = (result.data as { preferences?: unknown } | null)?.preferences;
    if (!saved || typeof saved !== "object") throw new ApiError(503, "L’enregistrement des préférences n’a pas été confirmé.");
    return Response.json(await view(saved, Boolean(user.email && user.email_confirmed_at), !user.is_anonymous, new URL(request.url).origin, await roleOf(db, user.id)), { headers: privateHeaders });
  } catch (error) { return failed(error); }
}
