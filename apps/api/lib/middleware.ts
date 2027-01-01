/** @file Request middleware, error handling and logging for `createApp`. */

import type {
  Context,
  ErrorHandler,
  MiddlewareHandler,
  NotFoundHandler,
} from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";

import type { HonoEnv } from "./context.js";
import type { ApiErrorCode } from "./error-codes.js";
import { formatError } from "./format-error.js";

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
 * Whether the client made the request for someone other than the signed-in user.
 *
 * Tabs share the session cookie, so a tab can go on acting for its user after
 * another one signed in as someone else. The client names the user it means in
 * `X-User-Id`. Only the server can compare: the app's code cannot read the
 * HttpOnly cookie, which can also change right after any check. Not an
 * authorization check, since the client can leave the header out.
 */
export function isForAnotherUser(headers: Headers, userId: string): boolean {
  const expected = headers.get("X-User-Id");
  return expected !== null && expected !== userId;
}

/** The answer to such a request. The code reaches the app from both kinds of routes. */
export const ANOTHER_USER_SIGNED_IN = {
  code: "ANOTHER_USER_SIGNED_IN" satisfies ApiErrorCode,
  message: "Another account is now signed in to this browser. Reload the page.",
} as const;

/** `isForAnotherUser` for Better Auth's routes; `protectedProcedure` has its own. */
export const refuseAnotherUser: MiddlewareHandler<HonoEnv> = async (
  c,
  next,
) => {
  const { headers } = c.req.raw;
  if (headers.has("X-User-Id")) {
    const session = await c.get("auth").api.getSession({
      headers,
      // Left to `/api/auth/get-session`: this would lose the renewed cookie
      query: { disableRefresh: true },
    });
    // Without a session the handler answers 401 where it needs one
    if (session && isForAnotherUser(headers, session.user.id)) {
      return c.json(ANOTHER_USER_SIGNED_IN, 409);
    }
  }
  await next();
};

/** Logs an error with its request ID. */
export function logError(c: Context, label: string, error: Error) {
  console.error(`[${c.get("requestId")}] ${label}:`, formatError(error));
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
