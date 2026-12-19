/**
 * @file Creates the development database if it is missing and local, so that
 * `db:migrate` works on a fresh clone.
 *
 * Connects to hosted databases too, but never creates one: Drizzle Kit exits
 * without a message when it can't connect, and this reports the reason.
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
  const serverUrl = new URL(url);
  serverUrl.pathname = "/postgres"; // Every server has this one by default.
  const server = new Client({ connectionString: serverUrl.href });
  try {
    await server.connect();
    await server.query(`create database ${escapeIdentifier(name)}`);
    console.log(`Created database ${name}`);
  } finally {
    await server.end();
  }
}
