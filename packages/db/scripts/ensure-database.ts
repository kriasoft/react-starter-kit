/**
 * @file Ensures that the development database exists, so that `db:migrate`
 * works on a fresh clone. Creates a missing one only if it is local, and starts
 * the default server in Docker if it isn't running.
 *
 * Connects to hosted databases too: Drizzle Kit exits without a message when it
 * can't connect, and this reports the reason.
 */

import { spawnSync } from "node:child_process";

import { Client, DatabaseError, escapeIdentifier } from "pg";

import "../drizzle.config";
import { isLocalDatabase } from "./local-database";
import { connectWhenReady, startPostgres } from "./local-postgres";
import { explainSetupError, SetupError } from "./setup-error";

const url = process.env.DATABASE_URL!;

try {
  await ensureDatabase();
} catch (error) {
  const explanation = explainSetupError(error, url);
  if (!explanation) throw error;
  console.error(`\n${explanation}\n`);
  process.exit(1);
}

async function ensureDatabase() {
  try {
    // The target comes first, so a role that can't create databases still works
    // with an existing one.
    await connectWhenReady(url, connect, () => startPostgres(docker));
  } catch (error) {
    const isMissing = error instanceof DatabaseError && error.code === "3D000";
    if (!isMissing || !isLocalDatabase(url)) throw error;
    await createDatabase(new Client(url).database!);
  }
}

async function connect() {
  const client = new Client({
    connectionString: url,
    // The port proxy of a starting container can hold a connection forever.
    connectionTimeoutMillis: isLocalDatabase(url) ? 10_000 : 0,
  });
  try {
    await client.connect();
  } finally {
    await client.end();
  }
}

function docker(...args: string[]) {
  const { error, status, stdout, stderr } = spawnSync("docker", args, {
    encoding: "utf8",
  });
  if (status === 0) return stdout;
  const isMissing = error && "code" in error && error.code === "ENOENT";
  const reason = isMissing
    ? "The `docker` command was not found."
    : `Docker failed:\n\n${stderr?.trim() || error?.message || `exit code ${status}`}`;
  throw new SetupError(
    `No Postgres at localhost:5432, and setup can't start one. ${reason}

Fix that, or start Postgres yourself, or set DATABASE_URL in .env.local to
another server. Then run \`bun db:migrate\`.`,
  );
}

async function createDatabase(name: string) {
  const maintenanceUrl = new URL(url);
  maintenanceUrl.pathname = "/postgres"; // Exists on every server by default.
  const maintenanceClient = new Client(maintenanceUrl.href);
  try {
    await maintenanceClient.connect();
    await maintenanceClient.query(`create database ${escapeIdentifier(name)}`);
    console.log(`Created database ${name}`);
  } finally {
    await maintenanceClient.end();
  }
}
