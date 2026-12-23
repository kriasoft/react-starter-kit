/** @file Request middleware, error handling and logging for `createApp`. */

import type {
  Context,
  ErrorHandler,
  MiddlewareHandler,
  NotFoundHandler,
} from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";

/**
 * Better Auth puts tokens in paths and query strings, so log route patterns.
 * Keep the tRPC path for its procedure names; input travels in the query or
 * body. Clients choose that path, so it stays percent-encoded: a `%0A` must
 * not forge a log line.
 */
function logPath(c: Context): string {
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
 * Logs an error's stack and root cause, as text because Workers logs drop the
 * causes of an error object. Skips causes in between: Drizzle's message holds
 * the query parameters, which can include a session token. They are still logged
 * if `error` itself carries that message.
 */
export function logError(c: Context, label: string, error: Error) {
  let root = error;
  const seen = new Set<Error>(); // A cycle would hang the server
  while (root.cause instanceof Error && !seen.has(root)) {
    seen.add(root);
    root = root.cause;
  }

  let text = error.stack ?? String(error); // Better Auth's can lack one on Bun
  if (root !== error) {
    text += `\nCaused by: ${root}`;
    if ("code" in root && root.code) text += ` (${root.code})`;
  }
  console.error(`[${c.get("requestId")}] ${label}:`, text);
}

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
  logError(c, `${c.req.method} ${logPath(c)}`, err);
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
