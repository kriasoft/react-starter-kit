import { Client, DatabaseError, escapeIdentifier } from "pg";

import { isLocalDatabase } from "./local-database";

/**
 * Serves the default `DATABASE_URL` in `.env`. The README and the quick start
 * show the same command; a test compares them.
 */
export const DOCKER_COMMAND = `docker run -d --name example-db -p 127.0.0.1:5432:5432 \\
  -e POSTGRES_PASSWORD=postgres postgres:18`;

/**
 * Explains the usual reasons why setup can't reach or create the database.
 * Returns `undefined` for any other error, which the caller must rethrow: a
 * wrong guess would hide the details.
 */
export function explainConnectionError(
  error: unknown,
  databaseUrl: string,
): string | undefined {
  // As the driver resolves them. Never print its password or the URL.
  const { host, port, user, database } = new Client(databaseUrl);
  const server = `${host}:${port}`;

  if (isServerDown(error)) {
    const problem = `Can't connect to Postgres at ${server}. Is it running?`;
    if (!isLocalDatabase(databaseUrl)) {
      return `${problem}

Check the server, and DATABASE_URL in .env.local.`;
    }
    return `${problem}

Start it, or set DATABASE_URL in .env.local to another server. To run one in
Docker for the default DATABASE_URL (localhost:5432, user and password
"postgres"):

${DOCKER_COMMAND}

If that container already exists, run \`docker start example-db\` instead.
Give Postgres a few seconds to start, then run \`bun db:migrate\` again.`;
  }

  if (!(error instanceof DatabaseError)) return;

  // The routine tells apart errors that share a code: 28000 is also a server
  // that requires SSL, and 42501 a role that may not connect.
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

function isServerDown(error: unknown) {
  if (!(error instanceof Error && "code" in error)) return false;
  // `localhost` can resolve to several addresses. The error is then an
  // AggregateError without a message, but with the code.
  if (error.code === "ECONNREFUSED") return true;
  // A unix socket that doesn't exist.
  return (
    error.code === "ENOENT" && "syscall" in error && error.syscall === "connect"
  );
}
