import { afterEach, expect, it, vi } from "vitest";

import { createApp } from "./app";
import type { HonoEnv } from "./context";

afterEach(() => vi.restoreAllMocks());

// Auth requests fail in the handler, matched tRPC calls in the session lookup.
// Only the members they reach exist.
const fail = () => {
  const root = Object.assign(new Error("Test cause"), { code: "42P01" });
  const queryError = new Error("Failed query, params: SECRET", { cause: root });
  throw new Error("Test error", { cause: queryError });
};
const app = createApp(
  () =>
    ({
      db: {},
      auth: { handler: fail, api: { getSession: fail } },
    }) as unknown as HonoEnv["Variables"],
);

function request(path: string) {
  return app.request(path, { headers: { "X-Request-Id": "test-request" } });
}

// The prefix shows which handler logged. The global one logs the route
// pattern, never the token in the path.
it.each([
  ["/api/auth/reset-password/SECRET", "[test-request] GET /api/auth/*:"],
  [
    "/api/trpc/config.socialProviders",
    "[test-request] tRPC error on config.socialProviders:",
  ],
])(
  "logs the request ID and root cause of errors on %s",
  async (path, prefix) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await request(path);

    expect(response.status).toBe(500);
    expect(response.headers.get("X-Request-Id")).toBe("test-request");
    expect(log).toHaveBeenCalledExactlyOnceWith(prefix, expect.any(String));
    const text = log.mock.calls[0][1];
    expect(text).toMatch(/Test error\n +at /);
    expect(text).toContain("Test cause");
    expect(text).toContain("42P01");
    expect(text).not.toContain("SECRET");
  },
);

// Better Auth's configuration errors have an empty stack.
it("logs the message of an error with an empty stack", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const error = Object.assign(new Error("Test error"), { stack: "" });

  await createApp(() => {
    throw error;
  }).request("/api/health");

  expect(log).toHaveBeenCalledExactlyOnceWith(
    expect.any(String),
    "Error: Test error",
  );
});

it.each([
  // Better Auth puts reset tokens in the path, verification tokens in the query.
  ["/api/auth/reset-password/SECRET?callbackURL=/", "GET /api/auth/* 500"],
  ["/api/auth/verify-email?token=SECRET", "GET /api/auth/* 500"],
  // Procedure names stay; input never does, and `%0A` stays encoded.
  [
    "/api/trpc/config.socialProviders,billing.subscription?batch=1&input=SECRET",
    "GET /api/trpc/config.socialProviders,billing.subscription 500",
  ],
  ["/api/trpc/x%0Ay", "GET /api/trpc/x%0Ay 404"],
])("logs %s without credentials", async (path, line) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const log = vi.spyOn(console, "log").mockImplementation(() => {});

  await request(path);

  expect(log).toHaveBeenCalledOnce();
  expect(log.mock.calls[0][0]).toMatch(
    new RegExp(`^\\[test-request\\] ${RegExp.escape(line)} \\d+ms$`),
  );
});
