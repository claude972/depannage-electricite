import { ApiError } from "@/lib/supabase/server";
import { SAFETY_COPY } from "@/shared/message-safety";

/** A blocked author is told why nothing leaves; 403 so that no screen proposes to send again. */
export function refuseBlockedAuthor(error: { code?: string; message?: string } | null) {
  if (error?.code === "P0001" && error.message === "Messages refused by recipient") throw new ApiError(403, SAFETY_COPY.writingBlocked, "messages_blocked");
}
