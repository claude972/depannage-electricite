// What still prevents an artisan application from being submitted or approved, as the database
// reports it (public.artisan_application_blockers, migrations 20261226120002 and 20261226120101), and how it is said.
export const APPLICATION_BLOCKER = /^(?:siret_key|credential_(?:missing|expired|refused):(?:registration|liability|qualification))$/;
const CREDENTIAL: Record<string, string> = {
  registration: "extrait Kbis ou inscription au registre",
  liability: "assurance responsabilité civile professionnelle",
  qualification: "diplôme ou qualification en électricité",
};
export function applicationBlockerLabel(code: string): string | null {
  if (code === "siret_key") return "le SIRET n’est pas valide (vérifiez les 14 chiffres)";
  const [state, kind] = code.split(":");
  if (!CREDENTIAL[kind]) return null;
  if (state === "credential_missing") return `pièce manquante : ${CREDENTIAL[kind]}`;
  if (state === "credential_expired") return `pièce expirée : ${CREDENTIAL[kind]}`;
  if (state === "credential_refused") return `pièce refusée ou à corriger : ${CREDENTIAL[kind]}`;
  return null;
}
/** Codes sent by the database (comma-separated detail of the refusal, or an array). Unknown codes are dropped. */
export function applicationBlockers(raw: unknown): string[] {
  const codes = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  return codes.filter((code): code is string => typeof code === "string" && APPLICATION_BLOCKER.test(code));
}
export function applicationBlockersText(codes: readonly string[]): string {
  return codes.map(applicationBlockerLabel).filter((label): label is string => label !== null).join(" ; ");
}
