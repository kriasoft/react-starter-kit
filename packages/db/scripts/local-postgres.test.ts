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
  // Answers by subcommand; a function can throw or change its answer.
  function fakeDocker(answers: Record<string, string | (() => string)>) {
    return vi.fn((...args: string[]) => {
      const command = args[0] === "--host" ? args[2] : args[0];
      const answer = answers[command] ?? "";
      return typeof answer === "function" ? answer() : answer;
    });
  }
  const commands = (docker: ReturnType<typeof fakeDocker>) =>
    docker.mock.calls.map((args) => (args[0] === "--host" ? args[2] : args[0]));
  const fail = (message: string) => () => {
    throw new SetupError(message);
  };
  const local = "unix:///var/run/docker.sock\n";

  it("creates the container on the local Docker", async () => {
    const docker = fakeDocker({ context: local });
    await startPostgres(docker);
    expect(commands(docker)).toEqual(["context", "ps", "run"]);
    for (const args of docker.mock.calls.slice(1))
      expect(args.slice(0, 2)).toEqual([
        "--host",
        "unix:///var/run/docker.sock",
      ]);
  });

  it("starts the existing container", async () => {
    const docker = fakeDocker({ context: local, ps: "abc\n" });
    await startPostgres(docker);
    expect(commands(docker)).toEqual(["context", "ps", "start"]);
    expect(docker.mock.lastCall?.at(-1)).toBe("abc");
  });

  it.each([
    "ssh://ann:s3cret@example.com",
    "tcp://127.0.0.1:2375",
    "npipe:////example/pipe/docker_engine",
  ])("refuses Docker at %s", async (host) => {
    const docker = fakeDocker({ context: host });
    const error = await startPostgres(docker).catch(String);
    expect(error).toMatch(/another machine/);
    expect(error).not.toContain(host);
    expect(commands(docker)).toEqual(["context"]);
  });

  const conflict = fail(
    'Conflict. The container name "/rsk-postgres" is already in use by container "abc".',
  );

  it("joins a setup that took the name first", async () => {
    let lookups = 0;
    const docker = fakeDocker({
      context: local,
      ps: () => (++lookups < 3 ? "" : "abc"),
      run: conflict,
    });
    const done = startPostgres(docker);
    await vi.runAllTimersAsync();
    await done;
    expect(commands(docker).at(-1)).toBe("start");
  });

  it("leaves a container alone that only has the name", async () => {
    const docker = fakeDocker({ context: local, run: conflict });
    const done = expect(startPostgres(docker)).rejects.toThrow("Conflict");
    await vi.runAllTimersAsync();
    await done;
    expect(commands(docker)).not.toContain("start");
  });

  it("passes on Docker's error", async () => {
    const docker = fakeDocker({
      context: local,
      run: fail("port is already allocated"),
    });
    await expect(startPostgres(docker)).rejects.toThrow("already allocated");
    expect(commands(docker)).toEqual(["context", "ps", "run"]);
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
    const start = () =>
      new Promise<void>((done) => setTimeout(done, 5 * 60_000));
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
