/**
 * @file Ensures that the development database exists, so that `db:migrate`
 * works on a fresh clone. Creates a missing one only if it is local.
 *
 * Connects to hosted databases too: Drizzle Kit exits without a message when it
 * can't connect, and this reports the reason.
 */

import { Client, DatabaseError, escapeIdentifier } from "pg";

import "../drizzle.config";
import { isLocalDatabase } from "./local-database";

const url = process.env.DATABASE_URL!;
const client = new Client({ connectionString: url });

try {
  // The target comes first, so a role that can't create databases still works
  // with an existing one.
  await client.connect();
} catch (error) {
  const isMissing = error instanceof DatabaseError && error.code === "3D000";
  if (!isMissing || !isLocalDatabase(url)) throw error;
  await createDatabase(client.database!);
} finally {
  await client.end();
}

async function createDatabase(name: string) {
  const maintenanceUrl = new URL(url);
  maintenanceUrl.pathname = "/postgres"; // Every server has this one by default.
  const maintenanceClient = new Client({
    connectionString: maintenanceUrl.href,
  });
  try {
    await maintenanceClient.connect();
    await maintenanceClient.query(`create database ${escapeIdentifier(name)}`);
    console.log(`Created database ${name}`);
  } finally {
    await maintenanceClient.end();
  }
}
