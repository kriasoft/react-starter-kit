import { spawnSync } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { resolve } from "node:path";

import { DatabaseError } from "pg";
import { describe, expect, it } from "vitest";

import { explainSetupError, SetupError } from "./setup-error";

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

describe("explainSetupError", () => {
  it("says when setup starts Postgres if a local server is down", () => {
    const message = explainSetupError(refused, LOCAL);
    expect(message).toContain("localhost:5432");
    expect(message).toMatch(/docker/i);
    expect(message).not.toContain("s3cret");
  });

  it("does not mention Docker for a hosted server", () => {
    const message = explainSetupError(refused, HOSTED);
    expect(message).toContain("db.example.com:5432");
    expect(message).not.toMatch(/docker/i);
    expect(message).not.toContain("s3cret");
  });

  it("passes on an error that explains itself", () => {
    expect(explainSetupError(new SetupError("Do this."), LOCAL)).toBe(
      "Do this.",
    );
  });

  it.each([wrongPassword, unknownRole])("explains: $message", (error) => {
    const message = explainSetupError(error, LOCAL);
    expect(message).toContain(error.message);
    expect(message).toContain("DATABASE_URL");
    expect(message).not.toContain("s3cret");
  });

  it("offers two fixes for a role without CREATEDB", () => {
    const message = explainSetupError(noCreateDb, LOCAL);
    expect(message).toContain('ALTER ROLE "ann" CREATEDB;');
    expect(message).toContain('CREATE DATABASE "app" OWNER "ann";');
    expect(message).not.toContain("s3cret");
  });

  it.each([
    ["an unknown error", new Error("Connection terminated unexpectedly")],
    [
      "a connection that pg_hba.conf rejects",
      databaseError("28000", "ClientAuthentication", "no pg_hba.conf entry"),
    ],
    [
      "a role that may not connect",
      databaseError("42501", "CheckMyDatabase", "permission denied"),
    ],
  ])("leaves %s to the caller", (_, error) => {
    expect(explainSetupError(error, LOCAL)).toBeUndefined();
  });
});

it("ends setup with the explanation instead of a stack trace", async () => {
  const url = `postgres://ann:s3cret@localhost:${await unusedPort()}/app`;
  const { status, stderr } = spawnSync(
    "bun",
    [resolve(__dirname, "ensure-database.ts")],
    {
      encoding: "utf8",
      env: { ...process.env, DATABASE_ENV: "development", DATABASE_URL: url },
    },
  );
  expect(stderr).toContain("Is it running?");
  expect(stderr).not.toMatch(/ECONNREFUSED|^\s+at /m);
  expect(status).toBe(1);
});

async function unusedPort() {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}
