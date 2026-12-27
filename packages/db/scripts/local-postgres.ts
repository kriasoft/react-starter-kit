/**
 * @file Runs the local Postgres server in Docker when there is none, and waits
 * for a server that is still starting. Why one server, and why under a fixed
 * name: docs/adr/0009-worktrees.md.
 */

import { Client, DatabaseError } from "pg";

import { isLocalDatabase } from "./local-database";
import { isRefused, SetupError } from "./setup-error";

// The name of the container, its label and its volume.
const NAME = "rsk-postgres";
// Only for a container that is ours: another one can have the name.
const STOP_HINT = `To stop the server: docker stop ${NAME}`;

/** Runs Docker with these arguments and returns its output, or throws. */
export type Docker = (...args: string[]) => string;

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
export async function startPostgres(docker: Docker): Promise<void> {
  // Docker applies `DOCKER_HOST` and the context here. Only a socket or a
  // local pipe is surely on this machine. Pin it, so that no later call can go
  // elsewhere. Never print it: a URL can hold a password.
  const host = docker(
    "context",
    "inspect",
    "--format",
    "{{.Endpoints.docker.Host}}",
  ).trim();
  if (!/^(unix:|npipe:\/{4}\.\/)/.test(host))
    throw new SetupError(
      "Docker's context or DOCKER_HOST may be another machine, so setup won't start Postgres there. Select a local Docker context, start Postgres yourself, or set DATABASE_URL in .env.local to another server.",
    );
  const local: Docker = (...args) => docker("--host", host, ...args);

  // Both, so that a container someone else made is never started.
  const find = () =>
    local(
      "ps",
      "--all",
      "--quiet",
      "--filter",
      `name=^/?${NAME}$`,
      "--filter",
      `label=${NAME}`,
    ).trim();

  let id = find();
  if (!id) {
    console.log(`No Postgres at localhost:5432. Creating one in Docker, as container ${NAME} with its data in volume ${NAME}.
The first time, this downloads the postgres:18 image, which can take a few minutes.`);
    try {
      local(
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
      console.log(STOP_HINT);
      return;
    } catch (error) {
      // Another worktree's setup can take the name first. Docker reserves it
      // before it lists the container.
      if (!/name\b.* is already in use/.test(String(error))) throw error;
      for (let i = 0; i < 20 && !(id = find()); i++) await sleep(500);
      if (!id) throw error;
    }
  }

  console.log(`Starting Postgres in Docker, container ${NAME}.`);
  local("start", id); // Does nothing if it is running.
  console.log(STOP_HINT);
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const LIMIT = 60_000;
const ATTEMPT_LIMIT = 10_000;

/**
 * Connects, and waits if a local server is still starting. If nothing listens
 * where the default server should be, calls `start` first.
 *
 * `connect` gets a time limit in milliseconds, 0 for none.
 */
export async function connectWhenReady(
  databaseUrl: string,
  connect: (timeout: number) => Promise<void>,
  start: () => Promise<void>,
): Promise<void> {
  if (!isLocalDatabase(databaseUrl)) return connect(0);

  let deadline = Date.now() + LIMIT;
  let waiting = false;
  let started = false;
  for (;;) {
    try {
      const left = Math.max(deadline - Date.now(), 1); // 0 means no limit.
      return await connect(Math.min(left, ATTEMPT_LIMIT));
    } catch (error) {
      if (isRefused(error)) {
        // Once a server has shown up, a refusal is part of its start.
        if (!waiting) {
          if (!isDefaultServer(databaseUrl)) throw error;
          await start();
          started = true;
          deadline = Date.now() + LIMIT; // Not counting the image download.
        }
      } else if (!isStarting(error)) throw error;

      waiting = true;
      if (Date.now() >= deadline) {
        const { host, port } = new Client(databaseUrl);
        const reason = isRefused(error) ? "connection refused" : String(error);
        const log = started ? `docker logs ${NAME}` : "its log";
        throw new SetupError(
          `Postgres at ${host}:${port} didn't accept connections within ${LIMIT / 1000} seconds (${reason}). See ${log}, then run \`bun db:migrate\` again.`,
        );
      }
      await sleep(500);
    }
  }
}

// Docker's port proxy accepts connections before Postgres does, and then resets,
// closes or holds them.
function isStarting(error: unknown) {
  if (error instanceof DatabaseError) return error.code === "57P03";
  if (!(error instanceof Error)) return false;
  return (
    ("code" in error && error.code === "ECONNRESET") ||
    error.message === "Connection terminated unexpectedly" ||
    error.message === "timeout expired"
  );
}
