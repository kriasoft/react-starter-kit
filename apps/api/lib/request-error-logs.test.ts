import { Hono } from "hono";
import { requestId } from "hono/request-id";
import { afterEach, expect, it, vi } from "vitest";

import api from "./app";
import { errorHandler } from "./middleware";

afterEach(() => vi.restoreAllMocks());

it.each(["/throws", "/api/trpc/config.socialProviders"])(
  "logs the request ID for errors on %s",
  async (path) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = new Hono();
    app.onError(errorHandler);
    app.use(requestId());
    app.get("/throws", () => {
      throw new Error("Test error");
    });
    // Missing database context makes the tRPC adapter fail before any query.
    app.route("/", api);

    const response = await app.request(path, {
      headers: { "X-Request-Id": "test-request" },
    });

    expect(response.status).toBe(500);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("test-request"),
      expect.any(Error),
    );
  },
);
