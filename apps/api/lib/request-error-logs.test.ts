import { Hono } from "hono";
import { requestId } from "hono/request-id";
import { afterEach, expect, it, vi } from "vitest";

import api from "./app";
import { errorHandler } from "./middleware";

afterEach(() => vi.restoreAllMocks());

// The exact prefix shows which handler logged: both answer 500.
it.each([
  ["/throws", "[test-request] GET /throws:"],
  [
    "/api/trpc/config.socialProviders",
    "[test-request] tRPC error on config.socialProviders:",
  ],
])("logs the request ID for errors on %s", async (path, message) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const app = new Hono();
  app.onError(errorHandler);
  app.use(requestId());
  app.get("/throws", () => {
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
