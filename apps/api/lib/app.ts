/**
 * @file The API: its routes, the tRPC router, and `createApp`, which wraps them
 * in the middleware every entry point shares.
 */

import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { ORGANIZATION_ERROR_CODES } from "better-auth/client/plugins";
import { DrizzleQueryError } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";
import { timing } from "hono/timing";

import { handleMcpRequest } from "../mcp/endpoint.js";
import { CONSENT_PATH, getConsentPageUrl, isMcpEnabled } from "../mcp/oauth.js";
import { accountRouter } from "../routers/account.js";
import { billingRouter } from "../routers/billing.js";
import { configRouter } from "../routers/config.js";
import { emailSuppressionRouter } from "../routers/email-suppression.js";
import { invitationRouter } from "../routers/invitation.js";
import { mcpRouter } from "../routers/mcp.js";
import type { HonoEnv } from "./context.js";
import type { Env } from "./env.js";
import {
  accessLog,
  errorHandler,
  logError,
  notFoundHandler,
  refuseAnotherUser,
  requestIdGenerator,
} from "./middleware.js";
import { router } from "./trpc.js";

/**
 * Better Auth's code for a duplicate, for the loser of two concurrent requests. Both
 * passed its check, and only the constraint stopped the second.
 */
function getDuplicateAnswer(error: unknown) {
  if (
    !(error instanceof DrizzleQueryError) ||
    !error.cause ||
    !("constraint" in error.cause)
  ) {
    return undefined;
  }
  switch (error.cause.constraint) {
    case "invitation_pending_org_email_unique":
      return ORGANIZATION_ERROR_CODES.USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION;
    case "organization_slug_unique":
      return ORGANIZATION_ERROR_CODES.ORGANIZATION_SLUG_ALREADY_TAKEN;
  }
}

// tRPC API router
const appRouter = router({
  account: accountRouter,
  billing: billingRouter,
  config: configRouter,
  emailSuppression: emailSuppressionRouter,
  invitation: invitationRouter,
  mcp: mcpRouter,
});

// HTTP routes
const routes = new Hono<HonoEnv>();

routes.get("/", (c) => c.redirect("/api"));

// Root endpoint with API information
routes.get("/api", (c) => {
  return c.json({
    name: "@repo/api",
    version: "0.0.0",
    endpoints: {
      trpc: "/api/trpc",
      auth: "/api/auth",
      health: "/api/health",
    },
    documentation: {
      trpc: "https://trpc.io",
      auth: "https://www.better-auth.com",
    },
  });
});

// Health check endpoint
routes.get("/api/health", (c) => {
  return c.json({ status: "healthy", timestamp: new Date().toISOString() });
});

// Authentication routes
routes.on(["GET", "POST"], "/api/auth/*", refuseAnotherUser, async (c) => {
  try {
    return await c.get("auth").handler(c.req.raw);
  } catch (error) {
    const answer = getDuplicateAnswer(error);
    if (!answer) throw error;
    return c.json({ code: answer.code, message: answer.message }, 400);
  }
});

// MCP endpoint, for AI assistants. A 404 unless it is enabled.
routes.all("/mcp", handleMcpRequest);

// Better Auth sends the browser here when an MCP client asks for access
routes.get(CONSENT_PATH, (c) =>
  isMcpEnabled(c.env)
    ? c.redirect(getConsentPageUrl(new URL(c.req.url).search.slice(1)))
    : c.notFound(),
);

// Where MCP clients find the authorization server. Better Auth serves these outside
// its base path. The site worker and `vite.config.ts` forward the same ones.
routes.get("/.well-known/oauth-protected-resource/mcp", serveOAuthMetadata);
routes.get(
  "/.well-known/oauth-authorization-server/api/auth",
  serveOAuthMetadata,
);

function serveOAuthMetadata(c: Context<HonoEnv>) {
  return isMcpEnabled(c.env) ? c.get("auth").handler(c.req.raw) : c.notFound();
}

// tRPC API routes
routes.use("/api/trpc/*", (c) => {
  return fetchRequestHandler({
    req: c.req.raw,
    router: appRouter,
    endpoint: "/api/trpc",
    async createContext({ req, resHeaders, info }) {
      const sessionData = await c.get("auth").api.getSession({
        headers: req.headers,
        // Left to `/api/auth/get-session`. The renewed cookie would be lost here, and
        // the next refresh is a day away.
        query: { disableRefresh: true },
      });

      return {
        req,
        res: c.res,
        resHeaders,
        info,
        env: c.env,
        db: c.get("db"),
        session: sessionData?.session ?? null,
        user: sessionData?.user ?? null,
      };
    },
    batching: {
      enabled: true,
    },
    onError({ error, path }) {
      logError(c, `tRPC error on ${path}`, error);
    },
  });
});

export type AppRouter = typeof appRouter;

/**
 * `init` runs before each route and returns `db` and `auth`; each entry point
 * decides their lifetime.
 */
export function createApp<Bindings extends Env = Env>(
  init: (c: Context<HonoEnv<Bindings>>) => HonoEnv["Variables"],
) {
  const app = new Hono<HonoEnv<Bindings>>();

  // Only the top-level app's `notFound` runs; a mounted app's is ignored.
  app.onError(errorHandler);
  app.notFound(notFoundHandler);

  app.use(secureHeaders());
  app.use(requestId({ generator: requestIdGenerator }));
  // Hono can drop the header `requestId` set if a handler returns a raw Response,
  // as Better Auth and tRPC do. Clients need it to find a failure in the log.
  app.use(async (c, next) => {
    await next();
    c.header("X-Request-Id", c.get("requestId"));
  });
  app.use(accessLog);
  // Shows the API's share of a response time in browser DevTools. Not on auth
  // routes, where durations could help tell registered emails from unknown ones.
  app.use("/api/trpc/*", timing({ totalDescription: "API" }));
  app.use(async (c, next) => {
    const { db, auth } = init(c);
    c.set("db", db);
    c.set("auth", auth);
    await next();
  });

  app.route("/", routes);

  return app;
}
