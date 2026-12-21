import { createAuth } from "./lib/auth.js";
import { createDb } from "./lib/db.js";
import type { Env } from "./lib/env.js";
import { createServer } from "./lib/server.js";

type CloudflareEnv = Env & { HYPERDRIVE: Hyperdrive };

// Per request: Workers forbids sharing I/O objects across requests.
export default createServer<CloudflareEnv>((c) => {
  const db = createDb(c.env.HYPERDRIVE.connectionString);
  return { db, auth: createAuth(db, c.env) };
});
