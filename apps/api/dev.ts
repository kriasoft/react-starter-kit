/**
 * @file Local development server. Runs on Bun, not workerd; Wrangler supplies
 * only the vars and Hyperdrive bindings from wrangler.jsonc.
 */

import { parseArgs } from "node:util";

import { Hono } from "hono";
import { logger } from "hono/logger";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";
import { getPlatformProxy } from "wrangler";

import api from "./index.js";
import { createAuth } from "./lib/auth.js";
import type { AppContext } from "./lib/context.js";
import { createDb } from "./lib/db.js";
import { envSchema, type Env } from "./lib/env.js";
import { errorHandler, notFoundHandler } from "./lib/middleware.js";

const { values: args } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    env: { type: "string" },
  },
});

type CloudflareEnv = {
  HYPERDRIVE_CACHED: Hyperdrive;
  HYPERDRIVE_UNCACHED: Hyperdrive;
} & Env;

/**
 * Fields whose precedence is handled separately from the generic local-env
 * overlay below.
 */
const SPECIAL_ENV_KEYS = new Set(["ENVIRONMENT", "APP_ORIGIN"]);

const localEnvKeys = Object.keys(envSchema.shape).filter(
  (key) => !SPECIAL_ENV_KEYS.has(key),
);

// Point both Hyperdrive bindings at `DATABASE_URL`, so the API and the `db:*`
// commands share a database. Validated here because Wrangler rejects a URL with
// any of these parts missing, in errors that never mention `DATABASE_URL`.
const databaseUrl = process.env.DATABASE_URL ?? "";
if (!/^postgres(ql)?:\/\/[^:@/]+:[^@/]+@[^/]+\/[^?]/.test(databaseUrl)) {
  throw new Error(
    "DATABASE_URL must look like postgres://user:password@host:5432/database. " +
      "Set it in .env.local or .env.",
  );
}
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_CACHED =
  databaseUrl;
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_UNCACHED =
  databaseUrl;

// persist:true maintains state across restarts in .wrangler directory
const cf = await getPlatformProxy<CloudflareEnv>({
  configPath: "./wrangler.jsonc",
  environment: args.env ?? "dev",
  persist: true,
});

// One client for all requests, or each would leave a connection open until it
// idles out. `worker.ts` can't do this: Workers forbids sharing I/O objects
// across requests. Doubles as `dbCached`, since local Hyperdrive has no cache.
const db = createDb(cf.env.HYPERDRIVE_UNCACHED);

const app = new Hono<AppContext>();

// Error and 404 handlers (must be on top-level app)
app.onError(errorHandler);
app.notFound(notFoundHandler);

// Standard middleware
app.use(secureHeaders());
app.use(requestId());
app.use(logger());

app.use(async (c, next) => {
  // Prefer local .env values for the remaining schema fields, falling back to
  // Cloudflare bindings. Deriving the keys keeps new fields in this merge.
  const env = {
    ...cf.env,
    ...Object.fromEntries(
      localEnvKeys.map((key) => [
        key,
        process.env[key] || cf.env[key as keyof typeof cf.env],
      ]),
    ),
    APP_ORIGIN:
      c.req.header("x-forwarded-origin") ||
      process.env.APP_ORIGIN ||
      c.env.APP_ORIGIN ||
      "http://localhost:5173",
  };

  c.set("db", db);
  c.set("dbCached", db);
  c.set("auth", createAuth(db, env)); // Per request: env depends on a header
  c.env = env; // tRPC copies c.env into ctx.env; keep it in sync with auth
  await next();
});

app.route("/", api);

export default app;
