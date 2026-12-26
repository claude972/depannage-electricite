// Universal links: what the site publishes so that a link received by e-mail opens the installed app.
// Only /dossier/<id> is claimed (the app has that screen); confirmation, password and invitation links
// stay on the website. Everything is a 404 until the store identifiers are configured.
import { ApiError, apiError } from "@/lib/supabase/server";

export const APP_LINK_PATH = "/dossier/*";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const IDENTIFIER = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*){2,}$/;
const headers = { "Cache-Control": "public, max-age=3600" };
type Env = Record<string, string | undefined>;

/** Apple: team identifier + bundle identifier. Null while either is missing or malformed. */
export function appleAssociation(env: Env) {
  const team = env.APPLE_TEAM_ID?.trim() ?? "", id = env.APP_STORE_IDENTIFIER?.trim() ?? "";
  if (!/^[A-Z0-9]{10}$/.test(team) || !IDENTIFIER.test(id)) return null;
  return { applinks: { details: [{ appIDs: [`${team}.${id}`], components: [{ "/": APP_LINK_PATH }] }] } };
}
/** Android: package + SHA-256 of the signing certificate(s), comma separated (Play signing key first). */
export function androidAssociation(env: Env) {
  const id = env.APP_STORE_IDENTIFIER?.trim() ?? "";
  const prints = (env.ANDROID_CERT_SHA256 ?? "").split(",").map((value) => value.trim().toUpperCase()).filter(Boolean);
  if (!IDENTIFIER.test(id) || !prints.length || prints.some((value) => !/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(value))) return null;
  return [{ relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: id, sha256_cert_fingerprints: prints } }];
}
export const associationResponse = (body: unknown) =>
  body ? Response.json(body, { headers }) : apiError(new ApiError(404, "Aucune application mobile n’est encore associée à ce site."));

/** Without the app installed, the same link opens the dossier on the website. */
export function dossierRedirect(id: string) {
  return new Response(null, { status: 307, headers: { Location: UUID.test(id) ? `/#detail/${id.toLowerCase()}` : "/", "Cache-Control": "no-store" } });
}
