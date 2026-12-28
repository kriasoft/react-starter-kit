/** @file What the app worker answers for a path without a file. */

import { expect, it } from "vitest";

import worker from "./worker";

const pageCacheControl = "public, max-age=0, must-revalidate";

// Like Cloudflare's binding, which looks for the file before it looks at the method, and
// applies `_headers` to a missing file too
const ASSETS = {
  async fetch({ url, method, headers }: Request) {
    if (new URL(url).pathname !== "/") {
      const response = new Response(null, {
        status: 404,
        headers: {
          "Cache-Control": "public, max-age=31536000, immutable",
          "X-Frame-Options": "DENY",
        },
      });
      // Read-only on Workers, but not in Happy DOM
      response.headers.set = () => {
        throw new TypeError("Can't modify immutable headers.");
      };
      return response;
    }
    if (method !== "GET" && method !== "HEAD") {
      return new Response(null, { status: 405 });
    }
    if (headers.get("If-None-Match") === '"page"') {
      return new Response(null, { status: 304 });
    }
    return new Response("page", {
      headers: { "Cache-Control": pageCacheControl },
    });
  },
};

const request = (path: string, init?: RequestInit) =>
  worker.fetch(new Request(`https://example.com${path}`, init), { ASSETS });

it.each([
  ["GET", "/_app/assets/old.js"],
  ["HEAD", "/_app/assets/old.js"],
  ["GET", "/_app"],
])("answers %s %s with a 404 that no cache keeps", async (method, path) => {
  const response = await request(path, { method });
  expect(response.status).toBe(404);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("X-Frame-Options")).toBe("DENY");
});

it.each(["/acme/settings", "/_apple"])(
  "answers %s with the page, which browsers revalidate",
  async (path) => {
    const response = await request(path);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe(pageCacheControl);
    expect(await response.text()).toBe("page");
  },
);

it("answers a page that has not changed with a 304", async () => {
  const headers = { "If-None-Match": '"page"' };
  expect((await request("/login", { headers })).status).toBe(304);
});

it.each(["/login", "/_app/assets/old.js"])(
  "refuses a POST to %s",
  async (path) => {
    expect((await request(path, { method: "POST" })).status).toBe(405);
  },
);
