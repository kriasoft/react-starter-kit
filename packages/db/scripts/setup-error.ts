import { Client, DatabaseError, escapeIdentifier } from "pg";

import { isLocalDatabase } from "./local-database";

/** A failure whose message already explains it. */
export class SetupError extends Error {}

/** Whether nothing listens at the server's address. */
export function isRefused(error: unknown): boolean {
  // Match the code: the message is empty if `localhost` has several addresses.
  return (
    error instanceof Error && "code" in error && error.code === "ECONNREFUSED"
  );
}

/**
 * Explains the usual reasons why setup can't reach or create the database.
 * Returns `undefined` for any other error, which the caller must rethrow: a
 * wrong guess would hide the details.
 */
export function explainSetupError(
  error: unknown,
  databaseUrl: string,
): string | undefined {
  if (error instanceof SetupError) return error.message;

  // As the driver resolves them. Never print the password or the URL.
  const { host, port, user, database } = new Client(databaseUrl);
  const server = `${host}:${port}`;

  if (isRefused(error)) {
    const problem = `Can't connect to Postgres at ${server}. Is it running?

Start it, or set DATABASE_URL in .env.local to another server.`;
    if (!isLocalDatabase(databaseUrl)) return problem;
    return `${problem} For the default
URL in .env, setup starts Postgres in Docker by itself.`;
  }

  if (!(error instanceof DatabaseError)) return;

  // The routine tells apart errors that share a code: 28000 is also a rejection
  // by pg_hba.conf, and 42501 a role that may not connect.
  if (
    error.code === "28P01" ||
    (error.code === "28000" && error.routine === "InitializeSessionUserId")
  ) {
    return `Postgres at ${server} refused the login: ${error.message}

Set DATABASE_URL in .env.local to a user and password that this server accepts.`;
  }

  if (error.code === "42501" && error.routine === "createdb") {
    const role = escapeIdentifier(user!);
    const name = escapeIdentifier(database!);
    return `Database ${name} doesn't exist at ${server}, and role ${role} can't create it.

Run one of these as a Postgres superuser, then \`bun db:migrate\` again:

ALTER ROLE ${role} CREATEDB;
CREATE DATABASE ${name} OWNER ${role};`;
  }
}
