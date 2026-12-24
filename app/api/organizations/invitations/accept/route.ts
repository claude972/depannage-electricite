import { z } from "zod";
import { ApiError, authenticatedClient, apiError, assertOrigin, dbError } from "@/lib/supabase/server";
import { validated } from "@/lib/supabase/validation";

const schema = z.object({ token: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
// The SQL command never says whether the link was revoked, used or expired (no enumeration):
// the message stays as vague, but it speaks about the invitation, not about a dossier.
const INVITATION_REFUSALS = {
  messages: {
    "Invitation unavailable": "Ce lien d’invitation n’est plus valable : il a été révoqué, déjà utilisé ou il a expiré. Demandez une nouvelle invitation au propriétaire de l’organisation.",
    "Already a member": "Vous êtes déjà membre de cette organisation : cette invitation n’est plus nécessaire.",
  },
};
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const { db } = await authenticatedClient();
    const data = await validated(request, schema);
    // SQL derives verified recipient identity from auth.users/auth.uid, not this body.
    const result = await db.rpc("accept_organization_invitation", { p_token: data.token });
    // The link names one address: say so, instead of a general « no access ».
    if (result.error?.code === "42501")
      throw new ApiError(403, "Cette invitation n’est pas destinée au compte connecté. Connectez-vous avec l’adresse e-mail qui l’a reçue, sur un compte client ou professionnel dont l’e-mail est confirmé.");
    dbError(result.error, INVITATION_REFUSALS);
    return Response.json(result.data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiError(error); }
}
