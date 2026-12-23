import { expect, it, vi } from "vitest";

import { createApp } from "./app";
import type { HonoEnv } from "./context";

it("sends Server-Timing for tRPC but not for auth", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const app = createApp(
    () =>
      ({
        db: {},
        auth: {
          handler: () => new Response(),
          api: { getSession: () => null },
        },
      }) as unknown as HonoEnv["Variables"],
  );

  const trpcResponse = await app.request(
    "/api/trpc/config.socialProviders",
    {},
    {},
  );
  const authResponse = await app.request("/api/auth/get-session");

  expect(trpcResponse.status).toBe(200);
  expect(trpcResponse.headers.get("Server-Timing")).toMatch(
    /dur=[\d.]+;desc="API"$/,
  );
  expect(authResponse.status).toBe(200);
  expect(authResponse.headers.has("Server-Timing")).toBe(false);
});
