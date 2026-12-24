import { handleNativePushDispatch, nativePushConfigured } from "@/lib/features/notifications/external-delivery/native-push";
import { handleWebPushDispatch, webPushConfiguration } from "@/lib/features/notifications/external-delivery/web-push";
import { adminClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 60;

// One scheduled call serves both kinds of device; each keeps its own queue claim.
export async function POST(request: Request) {
  if (nativePushConfigured(process.env)) {
    const native = await handleNativePushDispatch(request.clone(), process.env, adminClient, fetch);
    if (native.status === 403 || native.status === 422 || webPushConfiguration(process.env) === null) return native;
    const web = await handleWebPushDispatch(request, process.env, adminClient, fetch);
    return native.ok ? web : native;
  }
  return handleWebPushDispatch(request, process.env, adminClient, fetch);
}
