/**
 * @file Drops the linked worktree's own database, before the worktree is
 * removed. Refuses everywhere else.
 */

import { join } from "node:path";

import { Client, DatabaseError, escapeIdentifier } from "pg";

import "../drizzle.config";

const url = process.env.DATABASE_URL!;

// Here and not only in the package script, so that no caller can skip it.
// Passing the resolved URL makes the check refuse any but the worktree's own.
const check = Bun.spawnSync(
  [
    "bun",
    "--no-env-file",
    join(import.meta.dir, "../../../scripts/worktree.ts"),
    "--strict",
    "--linked",
  ],
  { env: { ...process.env, DATABASE_URL: url }, stderr: "inherit" },
);
if (!check.success) {
  console.error("Refusing to drop a database.");
  process.exit(1);
}

// The settings as the driver resolved them, which is what the check judged.
// Replacing the path in the URL can change how the driver parses the rest, and
// so which server it names.
const { database, host, port, user, password, ssl } = new Client(url);
const name = database!;
const client = new Client({
  host,
  port,
  user,
  password,
  ssl,
  database: "postgres", // Exists on every server by default.
});
// Outside the try: a server without that database also fails with 3D000.
await client.connect();
try {
  // FORCE, because Paradev runs this before it stops the workspace's terminals,
  // so `bun dev` can still be connected.
  await client.query(`drop database ${escapeIdentifier(name)} with (force)`);
  console.log(`Dropped database ${name}`);
} catch (error) {
  const isMissing = error instanceof DatabaseError && error.code === "3D000";
  if (!isMissing) throw error;
  console.log(`Database ${name} doesn't exist`);
} finally {
  await client.end();
}
