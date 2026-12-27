/** @file What the app worker answers for a path without a file. */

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

it.each(["GET", "HEAD"])(
  "answers %s for a missing bundle with a 404 that no cache keeps",
  async (method) => {
    const response = await request("/_app/assets/old.js", { method });
    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Frame-Options")).toBe("DENY");
  },
);

it.each(["/login", "/acme/settings?tab=1", "/_apple"])(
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
