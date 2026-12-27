/** @file What the app worker answers for a path without a file. */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import JSON5 from "json5";
import { expect, it } from "vitest";

import worker from "./worker";

// Like Cloudflare's: `_headers` applies to a missing file too, and a page that has not
// changed is a 304
const ASSETS = {
  async fetch(request: Request) {
    const headers = { "X-Frame-Options": "DENY" };
    if (new URL(request.url).pathname !== "/") {
      const cache = "public, max-age=31536000, immutable";
      return new Response(null, {
        status: 404,
        headers: { ...headers, "Cache-Control": cache },
      });
    }
    if (!["GET", "HEAD"].includes(request.method)) {
      return new Response(null, { status: 405, headers });
    }
    return request.headers.get("If-None-Match") === '"page"'
      ? new Response(null, { status: 304, headers })
      : new Response("page", { headers });
  },
};

const request = (path: string, init?: RequestInit) =>
  worker.fetch(new Request(`https://example.com${path}`, init), { ASSETS });

it.each([
  { method: "GET", path: "/_app/assets/old.js" },
  { method: "HEAD", path: "/_app/assets/old.js" },
  { method: "GET", path: "/_app/assets/old.css?v=1" },
  { method: "GET", path: "/_app/" },
])(
  "answers $method $path with a 404 that no cache keeps",
  async ({ method, path }) => {
    const headers = { "If-None-Match": '"page"' };
    const response = await request(path, { method, headers });
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Frame-Options")).toBe("DENY");
  },
);

it.each(["/login", "/acme/settings?tab=1", "/acme/report.pdf", "/_apple"])(
  "answers %s with the page",
  async (path) => {
    expect(await (await request(path)).text()).toBe("page");
    const headers = { "If-None-Match": '"page"' };
    expect((await request(path, { headers })).status).toBe(304);
  },
);

it.each(["/login", "/_app/assets/old.js"])(
  "refuses to POST to %s",
  async (path) => {
    expect((await request(path, { method: "POST" })).status).toBe(405);
  },
);

it("lets Cloudflare serve files, and only files, before the worker", () => {
  // With `not_found_handling`, a navigation to a missing bundle never reaches the
  // worker, and `ASSETS` has the page for it too
  const path = join(import.meta.dirname, "wrangler.jsonc");
  const { main, assets, env } = JSON5.parse(readFileSync(path, "utf8"));
  expect(main).toBe("./worker.ts");
  expect(assets).toEqual({ directory: "./dist", binding: "ASSETS" });
  // Environments inherit both
  for (const environment of Object.values(env)) {
    expect(environment).not.toHaveProperty("main");
    expect(environment).not.toHaveProperty("assets");
  }
});
