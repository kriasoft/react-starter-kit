/**
 * @file Runs the local Postgres server in Docker when there is none, and waits
 * for a server that is still starting. Why one server, and why under a fixed
 * name: docs/adr/0009-worktrees.md.
 */

import { Client, DatabaseError } from "pg";

import { isLocalDatabase } from "./local-database";
import { isConnectionRefusedError, SetupError } from "./setup-error";

// The name of the container, its label and its volume.
const NAME = "rsk-postgres";

/** Runs Docker with these arguments and returns its output, or throws. */
type Docker = (...args: string[]) => string;

/**
 * Whether a connection string names the server that `.env` expects, whatever
 * the database. Nothing else may start a container: any other server, a local
 * one included, is the developer's own.
 */
export function isDefaultServer(databaseUrl: string): boolean {
  // As the driver resolves them: parameters and `PG*` variables count.
  const { host, port, user, password } = new Client(databaseUrl);
  return (
    (host === "localhost" || host === "127.0.0.1") &&
    port === 5432 &&
    user === "postgres" &&
    password === "postgres"
  );
}

/**
 * Starts the server's container, or creates it. `docker` has no default, so
 * that no test can reach the real one by omission.
 */
export function startPostgres(docker: Docker): void {
  // Docker applies `DOCKER_HOST` and the context here. Only a socket or a local
  // pipe counts as this machine. Don't print it: a URL can hold a password.
  const endpoint = docker(
    "context",
    "inspect",
    "--format",
    "{{.Endpoints.docker.Host}}",
  );
  if (!/^(unix:|npipe:\/{4}\.\/)/.test(endpoint))
    throw new SetupError(
      `No Postgres at localhost:5432, and none was started, because Docker may be on another machine.

Unset DOCKER_HOST or select a local Docker context, or start Postgres yourself. Then run \`bun db:migrate\`.`,
    );

  // The label too, so that a container someone else made is never started.
  const id = docker(
    "ps",
    "--all",
    "--quiet",
    "--filter",
    `name=^/?${NAME}$`,
    "--filter",
    `label=${NAME}`,
  ).trim();

  if (id) {
    console.log(`Starting Docker container ${NAME}.`);
    docker("start", id); // Does nothing if it is running.
  } else {
    console.log(`No Postgres at localhost:5432. Creating Docker container ${NAME}, with its data in volume ${NAME}.
The first time, this downloads the Postgres image, which can take a few minutes.`);
    try {
      docker(
        "run",
        "--detach",
        "--quiet",
        "--name",
        NAME,
        "--label",
        NAME,
        // Back after a reboot, for `bun dev`, unless the developer stopped it.
        "--restart",
        "unless-stopped",
        "--publish",
        "127.0.0.1:5432:5432",
        "--env",
        "POSTGRES_PASSWORD=postgres",
        // From version 18 on, the image keeps its data in a subdirectory.
        "--volume",
        `${NAME}:/var/lib/postgresql`,
        "postgres:18",
      );
    } catch (error) {
      if (!/name\b.* is already in use/.test(String(error))) throw error;
      // Most likely by another worktree's setup, which starts the server. A
      // lookup can't confirm it: Docker reserves a name before it lists the
      // container.
      console.log(`Container name ${NAME} is already in use.`);
      return;
    }
  }
  console.log(
    `It starts with Docker, also after a reboot. To stop it, run \`docker stop ${NAME}\`, and to start it again, \`docker start ${NAME}\`.`,
  );
}

const READY_TIMEOUT_MS = 60_000;

/**
 * Checks that the server accepts connections, and waits if a local one is still
 * starting. If nothing listens where the default server should be, calls `start`
 * first.
 */
export async function ensurePostgres(
  databaseUrl: string,
  checkConnection: () => Promise<void>,
  start: () => void,
): Promise<void> {
  if (!isLocalDatabase(databaseUrl)) return checkConnection();

  // The first failure decides: start the server, wait for it, or give up.
  try {
    return await checkConnection();
  } catch (error) {
    if (isConnectionRefusedError(error) && isDefaultServer(databaseUrl))
      start();
    else if (!isStartupError(error)) throw error;
  }

  const { host, port } = new Client(databaseUrl);
  console.log(`Waiting for Postgres at ${host}:${port}.`);

  // From here on, a refusal is part of the start. The limit leaves out `start`,
  // and so the image download.
  const deadline = Date.now() + READY_TIMEOUT_MS;
  for (;;) {
    await new Promise((done) => setTimeout(done, 500));
    try {
      return await checkConnection();
    } catch (error) {
      if (!isConnectionRefusedError(error) && !isStartupError(error))
        throw error;
      if (Date.now() < deadline) continue;
      // The message is empty if `localhost` has several addresses.
      const reason =
        (error instanceof Error && error.message) || "connection refused";
      throw new SetupError(
        `Postgres at ${host}:${port} didn't accept connections within ${READY_TIMEOUT_MS / 1000} seconds (${reason}).

Check its log, with \`docker logs ${NAME}\` if it runs in that container. Then run \`bun db:migrate\`.`,
      );
    }
  }
}

// Docker's port proxy accepts connections before Postgres does, and then resets,
// closes or holds them until the check times out.
function isStartupError(error: unknown): boolean {
  if (error instanceof DatabaseError) return error.code === "57P03";
  if (!(error instanceof Error)) return false;
  return (
    ("code" in error && error.code === "ECONNRESET") ||
    error.message === "Connection terminated unexpectedly" ||
    error.message === "timeout expired"
  );
}
