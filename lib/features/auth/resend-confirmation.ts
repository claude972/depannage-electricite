// New confirmation link for an account created but not confirmed yet (web and native). The answer is
// the same whether the address is unknown, waiting or already confirmed: it never reveals an account.
import { z } from "zod";
import { ApiError } from "@/lib/supabase/server";
import { validated } from "@/lib/supabase/validation";
import { logServerError, logUnexpected } from "@/lib/server-log";
import { limitAccountEmails } from "./source-limit";
import { signupSchema, statelessSignupClient } from "./signup";

const HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const schema = z.object({ email: signupSchema.shape.email }).strict();
const UNAVAILABLE = "L’envoi du lien est momentanément indisponible. Réessayez.";

export async function resendConfirmationRoute(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    // The native application sends no Origin; a browser always does.
    if (origin !== null && origin !== url.origin) throw new ApiError(403, "Origine de la requête non autorisée.");
    const { email } = await validated(request, schema);
    limitAccountEmails(request);
    const { error } = await statelessSignupClient().auth.resend({
      type: "signup", email, options: { emailRedirectTo: new URL("/auth/confirm", url.origin).href },
    });
    if (error?.status === 429 || error?.code?.startsWith("over_"))
      throw new ApiError(429, "Un lien vient déjà d’être demandé. Patientez une minute avant de recommencer.");
    if (error && (error.status === undefined || error.status >= 500 || error.status === 0)) { logServerError("auth", error); throw new ApiError(503, UNAVAILABLE); }
    return Response.json({ status: "requested" }, { headers: HEADERS });
  } catch (error) {
    logUnexpected(error);
    const status = error instanceof ApiError ? error.status : error instanceof SyntaxError ? 400 : 503;
    const message = error instanceof ApiError ? error.message : status === 400 ? "Le contenu envoyé est invalide." : UNAVAILABLE;
    return Response.json({ error: message }, { status, headers: { ...HEADERS, ...(status === 429 ? { "Retry-After": "60" } : status === 503 ? { "Retry-After": "2" } : {}) } });
  }
}
