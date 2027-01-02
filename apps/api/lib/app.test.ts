import { beforeEach, expect, it, vi } from "vitest";

import { createApp } from "./app";
import type { HonoEnv } from "./context";

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

const app = createApp(() => ({}) as HonoEnv["Variables"]);

it.each(["/", "/api"])("has no page at %s", async (path) => {
  const response = await app.request(path);

  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: "Not Found", path });
});

it("answers the health check", async () => {
  const response = await app.request("/api/health");

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ status: "healthy" });
});
