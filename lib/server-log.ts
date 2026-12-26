// Unexpected failures, one JSON line each in the container log (docker logs domdepannage-site-1).
// Never the request body, never the query string; addresses, numbers and tokens are masked.
import type { AsyncLocalStorage } from "node:async_hooks";

type CurrentRequest = { id: string; route: string };
/** Set by serveur/site.mjs: the same short id is in the X-Request-Id answer header. */
const current = () => (globalThis as { domdepannageRequests?: AsyncLocalStorage<CurrentRequest> }).domdepannageRequests?.getStore();

export const maskPersonalData = (text: string) => text
  .replace(/[^\s@"'(<]+@[^\s@"')>]+/g, "[e-mail]")
  .replace(/(?=[\w.-]*\d)(?=[\w.-]*[A-Z])[\w.-]{24,}/g, "[jeton]")
  .replace(/\+?\d(?:[ .-]?\d){8,}/g, "[numéro]")
  .slice(0, 300);

export function logServerError(source: string, error: unknown, route?: string) {
  const e = (error !== null && typeof error === "object" ? error : {}) as { name?: unknown; code?: unknown; message?: unknown };
  const request = current();
  console.error(JSON.stringify({
    at: new Date().toISOString(), level: "error", source, request: request?.id, route: route ?? request?.route,
    name: typeof e.name === "string" ? e.name : undefined,
    code: typeof e.code === "string" || typeof e.code === "number" ? e.code : undefined,
    message: maskPersonalData(typeof e.message === "string" ? e.message : typeof error === "string" ? error : ""),
  }));
}

/** For the handlers that turn everything unknown into a 503: a refusal that already carries its own
 *  status is an expected answer, anything else is a defect to diagnose. */
export function logUnexpected(error: unknown) {
  if (error instanceof SyntaxError || typeof (error as { status?: unknown } | null)?.status === "number") return;
  logServerError("api", error);
}
