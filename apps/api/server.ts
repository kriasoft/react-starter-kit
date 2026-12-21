/**
 * @file Bun server entry point, bundled into the container image. Reads its
 * configuration from the environment once, at startup.
 */

import { z } from "zod";

import { createAuth } from "./lib/auth.js";
import { createDb } from "./lib/db.js";
import { serverEnvSchema } from "./lib/env.js";
import { createServer } from "./lib/server.js";

const parsed = serverEnvSchema.safeParse(process.env);
if (!parsed.success) {
  console.error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  process.exit(1);
}
// The server's own settings stay out of `env`, which reaches every request.
const { DATABASE_URL, DATABASE_POOL_MAX, PORT, ...env } = parsed.data;

// One pool and one auth instance for the process, unlike `worker.ts`.
const db = createDb(DATABASE_URL, { max: DATABASE_POOL_MAX });
const auth = createAuth(db, env);
// Better Auth finishes configuring asynchronously; fail before listening.
await auth.$context;

const app = createServer(() => ({ db, auth }));

const server = Bun.serve({
  hostname: "0.0.0.0",
  port: PORT,
  // Bun closes a connection after 10 silent seconds, cutting off a slow
  // handler. Request limits belong to the platform in front.
  idleTimeout: 0,
  // tRPC copies `c.env` into its context.
  fetch: (request) => app.fetch(request, env),
});
console.log(`Listening on ${server.url.origin}`);

// No deadline of our own: the host's grace period is the deadline.
let stopping = false;
async function shutdown() {
  if (stopping) process.exit(1); // A second signal forces the exit.
  stopping = true;
  console.log("Shutting down; draining requests in flight");
  await server.stop(); // Refuses new connections.
  await db.$client.end();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
