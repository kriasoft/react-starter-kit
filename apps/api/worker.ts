/** @file Cloudflare Workers entry point. */

import { createAuth } from "./lib/auth.js";
import { createDb } from "./lib/db.js";
import type { Env } from "./lib/env.js";
import { createServer } from "./lib/server.js";

type CloudflareEnv = Env & { HYPERDRIVE: Hyperdrive };

// Per request: Workers forbids sharing I/O objects across requests.
export default createServer<CloudflareEnv>(async (c, next) => {
  const db = createDb(c.env.HYPERDRIVE.connectionString);

  c.set("db", db);
  c.set("auth", createAuth(db, c.env));

  await next();
});
