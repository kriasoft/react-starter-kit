import { createApp } from "./lib/app.js";
import { createAuth } from "./lib/auth.js";
import { createDb } from "./lib/db.js";
import type { Env } from "./lib/env.js";

type CloudflareEnv = {
  HYPERDRIVE: Hyperdrive;
} & Env;

// Per request: Workers forbids sharing I/O objects across requests.
export default createApp<CloudflareEnv>((c) => {
  const db = createDb(c.env.HYPERDRIVE.connectionString);
  return { db, auth: createAuth(db, c.env) };
});
