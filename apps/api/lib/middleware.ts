/** @file Middleware and handlers for the top-level app (`lib/server.ts`). */

import type {
  Context,
  ErrorHandler,
  MiddlewareHandler,
  NotFoundHandler,
} from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";

/**
 * The path to log: the matched route pattern, not the URL, because Better Auth
 * puts tokens in both (`/reset-password/:token`, `?token=`). A tRPC path is
 * kept for its procedure names: input travels in the query or body. It stays
 * percent-encoded, because clients choose it and a `%0A` must not forge a line.
 */
export function logPath(c: Context): string {
  const route = routePath(c, -1);
  return route === "/api/trpc/*" ? new URL(c.req.url).pathname : route;
}

/** One line per request, once it is answered: `[id] GET /api/health 200 3ms`. */
export const accessLog: MiddlewareHandler = async (c, next) => {
  const start = performance.now();
  await next();
  const ms = Math.round(performance.now() - start);
  console.log(
    `[${c.get("requestId")}] ${c.req.method} ${logPath(c)} ${c.res.status} ${ms}ms`,
  );
};

/**
 * Global error handler for top-level Hono apps.
 *
 * Handles HTTPException specially (returns its response),
 * logs unexpected errors and returns a generic 500.
 */
export const errorHandler: ErrorHandler = (err, c) => {
  if (err instanceof HTTPException) {
    // getResponse() is not context-aware; merge headers from middleware
    const res = err.getResponse();
    const headers = new Headers(res.headers);
    c.res.headers.forEach((v, k) => headers.set(k, v));
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  }
  console.error(`[${c.get("requestId")}] ${c.req.method} ${logPath(c)}:`, err);
  return c.json({ error: "Internal Server Error" }, 500);
};

/**
 * 404 handler for unmatched routes.
 *
 * Must be registered on top-level app (notFound on mounted sub-apps is ignored).
 */
export const notFoundHandler: NotFoundHandler = (c) => {
  return c.json({ error: "Not Found", path: c.req.path }, 404);
};

/**
 * Request ID generator using Cloudflare Ray ID when available.
 */
export function requestIdGenerator(c: Context): string {
  return c.req.header("cf-ray") ?? crypto.randomUUID();
}
