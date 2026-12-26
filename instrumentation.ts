// Errors thrown while rendering a page or running a route: Next.js reports them here.
import type { Instrumentation } from "next";

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { logServerError } = await import("./lib/server-log");
  logServerError(context.routeType, error, `${request.method} ${request.path.split("?")[0]}`);
};
