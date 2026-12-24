import { z } from "zod";
import { handleNativePushEnrollment } from "@/lib/features/notifications/external-delivery/native-push";
import { adminClient, ApiError, authenticatedClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Application only: a Bearer token is required, a browser cookie is never enough.
function handler(request: Request) {
  return handleNativePushEnrollment(request, {
    env: process.env,
    admin: adminClient,
    async authenticate() {
      const jwt = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
      if (!jwt) throw new ApiError(401, "Session indisponible.");
      const { user, db } = await authenticatedClient(request);
      const { data, error } = await db.auth.getClaims(jwt);
      const session = z.uuid().safeParse(data?.claims.session_id);
      if (error || data?.claims.sub !== user.id || !session.success) throw new ApiError(401, "Session indisponible.");
      return { actor: user.id, session: session.data };
    },
  });
}

export const GET = handler;
export const POST = handler;
