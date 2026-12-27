import { DatabaseError } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  connectWhenReady,
  isDefaultServer,
  startPostgres,
} from "./local-postgres";
import { SetupError } from "./setup-error";

const DEFAULT = "postgres://postgres:postgres@localhost:5432/example";

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("isDefaultServer", () => {
  it.each([
    DEFAULT,
    "postgres://postgres:postgres@127.0.0.1:5432/app_wt_fix_1a2b3c4d",
    "postgres://postgres:postgres@db.example.com/example?host=localhost",
  ])("accepts %s", (url) => {
    expect(isDefaultServer(url)).toBe(true);
  });

  it.each([
    "postgres://postgres:postgres@localhost:5433/example",
    "postgres://ann:postgres@localhost:5432/example",
    "postgres://postgres:s3cret@localhost:5432/example",
    "postgres://postgres:postgres@127.0.0.2:5432/example",
    "postgres://postgres:postgres@[::1]:5432/example",
    "postgres://postgres:postgres@db.example.com:5432/example",
    "postgres://postgres:postgres@localhost:5432/example?host=db.example.com",
    "postgres://postgres:postgres@localhost:5432/example?port=6432",
  ])("rejects %s", (url) => {
    expect(isDefaultServer(url)).toBe(false);
  });
});

describe("startPostgres", () => {
  // Answers by subcommand. An error is thrown.
  function fakeDocker(answers: Record<string, string | Error>) {
    return vi.fn((...args: string[]) => {
      const answer = answers[args[0]] ?? "";
      if (answer instanceof Error) throw answer;
      return answer;
    });
  }
  const commands = (docker: ReturnType<typeof fakeDocker>) =>
    docker.mock.calls.map(([command]) => command);
  const local = "unix:///var/run/docker.sock\n";

  it("creates the container", () => {
    const docker = fakeDocker({ context: local });
    startPostgres(docker);
    expect(commands(docker)).toEqual(["context", "ps", "run"]);
  });

  it("starts the existing container", () => {
    const docker = fakeDocker({ context: local, ps: "abc\n" });
    startPostgres(docker);
    expect(commands(docker)).toEqual(["context", "ps", "start"]);
    expect(docker).toHaveBeenLastCalledWith("start", "abc");
  });

  it.each([
    "ssh://ann:s3cret@example.com",
    "tcp://127.0.0.1:2375",
    "npipe:////example/pipe/docker_engine",
  ])("refuses Docker at %s", (host) => {
    const docker = fakeDocker({ context: host });
    expect(() => startPostgres(docker)).toThrow(/another machine/);
    expect(() => startPostgres(docker)).not.toThrow(host);
    expect(commands(docker)).not.toContain("run");
  });

  it("leaves the start to a setup that took the name first", () => {
    const run = new SetupError(
      'Conflict. The container name "/rsk-postgres" is already in use by container "abc".',
    );
    const docker = fakeDocker({ context: local, run });
    startPostgres(docker);
    expect(commands(docker)).toEqual(["context", "ps", "run"]);
  });

  it("passes on Docker's error", () => {
    const run = new SetupError("port is already allocated");
    const docker = fakeDocker({ context: local, run });
    expect(() => startPostgres(docker)).toThrow(run);
  });
});

describe("connectWhenReady", () => {
  const withCode = (error: Error, code: string) =>
    Object.assign(error, { code });
  const refused = withCode(new AggregateError([]), "ECONNREFUSED");
  const starting = withCode(
    new DatabaseError("the database system is starting up", 0, "error"),
    "57P03",
  );
  const wrongPassword = withCode(
    new DatabaseError("password authentication failed", 0, "error"),
    "28P01",
  );
  const closed = new Error("Connection terminated unexpectedly");

  // Fails with each error in turn, then connects.
  function connectAfter(...errors: Error[]) {
    return vi.fn(async () => {
      const error = errors.shift();
      if (error) throw error;
    });
  }

  it("uses a reachable server as it is", async () => {
    const start = vi.fn();
    await connectWhenReady(DEFAULT, connectAfter(), start);
    expect(start).not.toHaveBeenCalled();
  });

  it("starts the default server once and waits for it", async () => {
    const start = vi.fn();
    const reset = withCode(new Error("read ECONNRESET"), "ECONNRESET");
    const connect = connectAfter(refused, refused, reset, closed, starting);
    const done = connectWhenReady(DEFAULT, connect, start);
    await vi.runAllTimersAsync();
    await done;
    expect(start).toHaveBeenCalledOnce();
    expect(connect).toHaveBeenCalledTimes(6);
  });

  it("does not replace a server that is restarting", async () => {
    const start = vi.fn();
    const done = connectWhenReady(
      DEFAULT,
      connectAfter(starting, refused),
      start,
    );
    await vi.runAllTimersAsync();
    await done;
    expect(start).not.toHaveBeenCalled();
  });

  it.each([
    ["another local server", DEFAULT.replace("5432", "5433"), refused],
    ["a hosted server", DEFAULT.replace("localhost", "db.example.com"), closed],
    ["wrong credentials", DEFAULT, wrongPassword],
    ["an unknown error", DEFAULT, new Error("unknown")],
  ])("fails at once for %s", async (_, url, error) => {
    const start = vi.fn();
    const connect = connectAfter(error);
    await expect(connectWhenReady(url, connect, start)).rejects.toBe(error);
    expect(connect).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
  });

  it("gives up after the limit, without counting the start", async () => {
    const connect = vi.fn(async () => {
      throw refused;
    });
    const start = () => void vi.advanceTimersByTime(5 * 60_000);
    const began = Date.now();
    const done = expect(
      connectWhenReady(DEFAULT, connect, start),
    ).rejects.toThrow("docker logs rsk-postgres");
    await vi.runAllTimersAsync();
    await done;
    const waited = Date.now() - began - 5 * 60_000;
    expect(waited).toBeGreaterThanOrEqual(60_000);
    expect(waited).toBeLessThan(62_000);
  });
});
