/** @file What the site worker makes of the answers from its static files. */

import { expect, it } from "vitest";

import worker from "./worker";

const ASSETS = {
  fetch: async (input: Request | URL) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (pathname === "/404") return new Response("Page not found");
    if (pathname === "/pricing/") return new Response("Pricing");
    return new Response(null, { status: 404 });
  },
} as unknown as Fetcher;

it("answers a missing page with the 404 page and status 404", async () => {
  const response = await worker.request("/pricing/typo", {}, { ASSETS });
  expect(response.status).toBe(404);
  expect(await response.text()).toBe("Page not found");
});

it("leaves an existing page as it is", async () => {
  const response = await worker.request("/pricing/", {}, { ASSETS });
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("Pricing");
});
