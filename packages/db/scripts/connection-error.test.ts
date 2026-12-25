import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { resolve } from "node:path";

import { DatabaseError } from "pg";
import { describe, expect, it } from "vitest";

import { DOCKER_COMMAND, explainConnectionError } from "./connection-error";

const LOCAL = "postgres://ann:s3cret@localhost:5432/app";
const HOSTED = "postgres://ann:s3cret@db.example.com:5432/app";

const refused = Object.assign(new AggregateError([]), { code: "ECONNREFUSED" });

function databaseError(code: string, routine: string, message: string) {
  const error = new DatabaseError(message, message.length, "error");
  return Object.assign(error, { code, routine });
}

const wrongPassword = databaseError(
  "28P01",
  "auth_failed",
  'password authentication failed for user "ann"',
);
const unknownRole = databaseError(
  "28000",
  "InitializeSessionUserId",
  'role "ann" does not exist',
);
const noCreateDb = databaseError(
  "42501",
  "createdb",
  "permission denied to create database",
);

describe("explainConnectionError", () => {
  it("offers Docker when a local server is down", () => {
    const message = explainConnectionError(refused, LOCAL);
    expect(message).toContain("localhost:5432");
    expect(message).toContain(DOCKER_COMMAND);
  });

  it("does not offer Docker for a hosted server", () => {
    const message = explainConnectionError(refused, HOSTED);
    expect(message).toContain("db.example.com:5432");
    expect(message).not.toMatch(/docker/i);
  });

  it("treats a missing unix socket as a server that is down", () => {
    const error = Object.assign(new Error(), {
      code: "ENOENT",
      syscall: "connect",
    });
    const url = "postgres:///app?host=/var/run/postgresql";
    expect(explainConnectionError(error, url)).toContain("/var/run/postgresql");
  });

  it.each([wrongPassword, unknownRole])("explains: $message", (error) => {
    const message = explainConnectionError(error, LOCAL);
    expect(message).toContain(error.message);
    expect(message).toContain("DATABASE_URL");
  });

  it("says how to get a database that the role can't create", () => {
    const message = explainConnectionError(noCreateDb, LOCAL);
    expect(message).toContain('ALTER ROLE "ann" CREATEDB;');
    expect(message).toContain('CREATE DATABASE "app" OWNER "ann";');
  });

  it.each([refused, wrongPassword, unknownRole, noCreateDb])(
    "never prints the password: $code",
    (error) => {
      for (const url of [LOCAL, HOSTED]) {
        expect(explainConnectionError(error, url)).not.toContain("s3cret");
      }
    },
  );

  it.each([
    ["an unknown error", new Error("Connection terminated unexpectedly")],
    [
      "a missing file",
      Object.assign(new Error(), { code: "ENOENT", syscall: "open" }),
    ],
    [
      "a server that requires SSL",
      databaseError("28000", "ClientAuthentication", "no pg_hba.conf entry"),
    ],
    [
      "a role that may not connect",
      databaseError("42501", "CheckMyDatabase", "permission denied"),
    ],
  ])("leaves %s to the caller", (_, error) => {
    expect(explainConnectionError(error, LOCAL)).toBeUndefined();
  });
});

it("ends setup with the explanation instead of a stack trace", async () => {
  const { status, stderr } = ensureDatabase(
    `postgres://ann:s3cret@localhost:${await unusedPort()}/app`,
  );
  expect(stderr).toContain(DOCKER_COMMAND);
  expect(stderr).not.toMatch(/ECONNREFUSED|^\s+at /m);
  expect(status).toBe(1);
});

// A project may rewrite or remove these pages, so only existing copies count.
it.each(["README.md", "docs/getting-started/quick-start.md"])(
  "%s shows the same Docker command",
  (file) => {
    const path = resolve(__dirname, "../../..", file);
    const text = existsSync(path) ? readFileSync(path, "utf8") : "";
    const copies =
      text.match(/^docker run (?:.*\\\n)*.*\bpostgres:.*$/gm) ?? [];
    for (const copy of copies) expect(copy).toBe(DOCKER_COMMAND);
  },
);

function ensureDatabase(url: string) {
  return spawnSync("bun", [resolve(__dirname, "ensure-database.ts")], {
    encoding: "utf8",
    env: { ...process.env, DATABASE_ENV: "development", DATABASE_URL: url },
  });
}

async function unusedPort() {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}
