import { Hono } from "hono";
import { requestId } from "hono/request-id";
import { afterEach, expect, it, vi } from "vitest";

import api from "./app";
import { accessLog, errorHandler } from "./middleware";

afterEach(() => vi.restoreAllMocks());

// The exact prefix shows which handler logged: both answer 500. The first
// logs the route pattern, not the token in the path.
it.each([
  ["/throws/SECRET", "[test-request] GET /throws/:token:"],
  [
    "/api/trpc/config.socialProviders",
    "[test-request] tRPC error on config.socialProviders:",
  ],
])("logs the request ID for errors on %s", async (path, message) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const app = new Hono();
  app.onError(errorHandler);
  app.use(requestId());
  app.get("/throws/:token", () => {
    throw new Error("Test error");
  });
  // Without `createServer`, nothing sets `auth`, so tRPC's context fails
  // before any query.
  app.route("/", api);

  const response = await app.request(path, {
    headers: { "X-Request-Id": "test-request" },
  });

  expect(response.status).toBe(500);
  expect(log).toHaveBeenCalledWith(message, expect.any(Error));
});

it.each([
  // Better Auth puts reset tokens in the path, verification tokens in the query.
  ["/api/auth/reset-password/SECRET?callbackURL=/", "GET /api/auth/* 200"],
  ["/api/auth/verify-email?token=SECRET", "GET /api/auth/* 200"],
  // Procedure names stay; input never does, and `%0A` stays encoded.
  ["/api/trpc/a.b,c.d?batch=1&input=SECRET", "GET /api/trpc/a.b,c.d 200"],
  ["/api/trpc/x%0Ay", "GET /api/trpc/x%0Ay 200"],
])("logs %s without credentials", async (path, line) => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const routes = new Hono();
  routes.get("/api/auth/*", (c) => c.text("ok"));
  routes.get("/api/trpc/*", (c) => c.text("ok"));
  const app = new Hono();
  app.use(requestId());
  app.use(accessLog);
  app.route("/", routes);

  await app.request(path, { headers: { "X-Request-Id": "test-request" } });

  expect(log).toHaveBeenCalledOnce();
  expect(log.mock.calls[0][0]).toMatch(
    new RegExp(`^\\[test-request\\] ${RegExp.escape(line)} \\d+ms$`),
  );
});
