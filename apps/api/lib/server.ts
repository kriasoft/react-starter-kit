/**
 * @file The Hono stack every entry point shares: `worker.ts`, `server.ts` and
 * `dev.ts` differ only in how they provide `db` and `auth`.
 */

import { Hono, type MiddlewareHandler } from "hono";
import { logger } from "hono/logger";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";

import app from "./app.js";
import type { HonoEnv } from "./context.js";
import type { Env } from "./env.js";
import {
  errorHandler,
  notFoundHandler,
  requestIdGenerator,
} from "./middleware.js";

/**
 * Wraps the API in the error handlers and middleware, with `init` running
 * before any route. `init` must set `db` and `auth`; each entry point builds
 * them with its own lifetime.
 */
export function createServer<Bindings extends Env = Env>(
  init: MiddlewareHandler<HonoEnv<Bindings>>,
) {
  const server = new Hono<HonoEnv<Bindings>>();

  // Only the top-level app's handlers run; a mounted app's are ignored.
  server.onError(errorHandler);
  server.notFound(notFoundHandler);

  server.use(secureHeaders());
  server.use(requestId({ generator: requestIdGenerator }));
  server.use(logger());
  server.use(init);

  server.route("/", app);

  return server;
}
