/**
 * Règles de sécurité du navigateur (CSP) pour toutes les pages. Le site ne parle qu’à lui-même, à
 * l’origine de l’API (données, comptes, photos signées, temps réel) et aux images de la carte.
 * Lu à la construction. Valeurs larges en développement, ou si l’adresse de l’API est absente.
 * Les scripts en ligne restent permis : Next.js en écrit dans chaque page, et un jeton par requête
 * imposerait de recalculer à chaque visite toutes les pages préconstruites.
 */
export function contentSecurityPolicy(apiUrl: string | undefined, development: boolean): string {
  let api: URL | null = null;
  try { api = new URL(apiUrl ?? ""); } catch {}
  const strict = !development && api && /^https?:$/.test(api.protocol);
  const connect = strict ? `${api!.origin} ${api!.origin.replace(/^http/, "ws")}` : `https: wss:${development ? " ws: http:" : ""}`;
  const images = strict ? `${api!.origin} https://tile.openstreetmap.org` : "https:";
  return `default-src 'self'; script-src 'self' 'unsafe-inline'${development ? " 'unsafe-eval'" : ""}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: ${images}; font-src 'self' data:; connect-src 'self' ${connect}; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`;
}
