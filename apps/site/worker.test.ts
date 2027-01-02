/** @file How the site worker answers the requests that static files leave to it. */

import { expect, it, vi } from "vitest";

import worker from "./worker";

const fetcher = (name: string) =>
  ({ fetch: async () => new Response(name) }) as unknown as Fetcher;

const request = (path: string, headers?: HeadersInit, method = "GET") =>
  worker.request(
    path,
    { method, headers },
    {
      ASSETS: fetcher("marketing"),
      APP_SERVICE: fetcher("app"),
      API_SERVICE: fetcher("api"),
    },
  );

it.each([
  // Organizations, whether they exist or not
  { path: "/acme", answer: "app" },
  { path: "/acme/", answer: "app" },
  { path: "/acme/settings/members?tab=1", answer: "app" },
  // Only the first segment counts, so a page of the app can end in a file name
  { path: "/acme/files/report.pdf", answer: "app" },
  // Where the app sends an organization with a reserved slug, to change it
  { path: "/login/settings/general", answer: "app" },
  { path: "/harbor-studio-0123456789abcdef", answer: "app" },
  // Other pages of the app
  { path: "/login", answer: "app" },
  { path: "/settings/account", answer: "app" },
  { path: "/_app/assets/index.js", answer: "app" },
  { path: "/oauth/consent?client_id=1", answer: "app" },
  { path: "/api/health", answer: "api" },
  { path: "/mcp", answer: "api" },
  { path: "/.well-known/oauth-protected-resource/mcp", answer: "api" },
  { path: "/.well-known/oauth-authorization-server/api/auth", answer: "api" },
  // The first segment cannot be a slug
  { path: "/pricing/typo", answer: "marketing" },
  { path: "/home/typo", answer: "marketing" },
  { path: "/blog/post", answer: "marketing" },
  { path: "/members", answer: "marketing" },
  { path: "/mcp/typo", answer: "marketing" },
  { path: "/cdn-cgi/trace", answer: "marketing" },
  { path: "/wp-login.php", answer: "marketing" },
  { path: "/.well-known/security.txt", answer: "marketing" },
  { path: "/.env", answer: "marketing" },
  { path: "/settings.php", answer: "marketing" },
  { path: "/_astro/gone.css", answer: "marketing" },
  { path: "/en", answer: "marketing" },
  { path: "/Acme", answer: "marketing" },
  { path: "/caf%C3%A9", answer: "marketing" },
  { path: "//acme", answer: "marketing" },
])("answers $path from the $answer worker", async ({ path, answer }) => {
  expect(await (await request(path)).text()).toBe(answer);
});

it("adds noindex to organization URLs, and only those", async () => {
  const robots = async (path: string) =>
    (await request(path)).headers.get("X-Robots-Tag");
  expect(await robots("/acme/settings")).toBe("noindex");
  expect(await robots("/pricing/typo")).toBeNull();
});

it("routes / by the auth hint, uncached", async () => {
  const visitor = await request("/");
  expect(await visitor.text()).toBe("marketing");
  const user = await request("/", { Cookie: "__Host-auth=1" });
  expect(await user.text()).toBe("app");
  // Over HTTP in development
  const developer = await request("/", { Cookie: "auth=1" });
  expect(await developer.text()).toBe("app");
  const head = await request("/", { Cookie: "__Host-auth=1" }, "HEAD");
  for (const { headers } of [visitor, user, head]) {
    expect(headers.get("Cache-Control")).toBe("private, no-store");
    expect(headers.get("Vary")).toBe("Cookie");
  }
});

it("serves the homepage at /home with the auth hint, else redirects to /, uncached", async () => {
  const fetch = vi.fn(
    async (_url: URL) =>
      new Response("homepage", {
        headers: { "Cache-Control": "public, max-age=0" },
      }),
  );
  const open = (cookie?: string) =>
    worker.request(
      "/home",
      { headers: cookie ? { Cookie: cookie } : {} },
      { ASSETS: { fetch } },
    );

  // Both cookie names. A stale hint gets the page too: the worker checks nothing else
  for (const cookie of ["__Host-auth=1", "auth=1"]) {
    const user = await open(cookie);
    expect(user.status).toBe(200);
    expect(await user.text()).toBe("homepage");
    expect(user.headers.get("Cache-Control")).toBe("private, no-store");
    expect(user.headers.get("Vary")).toBe("Cookie");
  }
  expect(fetch.mock.calls.map(([url]) => url.pathname)).toEqual(["/", "/"]);

  // Only the value 1 is a hint
  for (const cookie of [undefined, "__Host-auth=0"]) {
    const visitor = await open(cookie);
    expect(visitor.status).toBe(302);
    expect(visitor.headers.get("Location")).toBe("/");
    expect(visitor.headers.get("Cache-Control")).toBe("private, no-store");
    expect(visitor.headers.get("Vary")).toBe("Cookie");
  }
  // No loop: without a hint, `/` answers
  expect((await request("/")).status).toBe(200);

  const location = async (path: string) =>
    (await request(path)).headers.get("Location");
  expect(await location("/home?utm_source=x")).toBe("/?utm_source=x");
  expect(await location("/home/?utm_source=x")).toBe("/home?utm_source=x");
});

it("answers a missing page with the 404 page, its headers and status 404", async () => {
  const fetch = vi.fn(
    async (_url: URL) =>
      new Response("Page not found", {
        headers: { "X-Robots-Tag": "noindex" },
      }),
  );
  const response = await worker.request(
    "/pricing/typo",
    {},
    { ASSETS: { fetch } },
  );
  expect(response.status).toBe(404);
  expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
  expect(await response.text()).toBe("Page not found");
  // The worker runs only when no file matches, so it need not look again
  expect(fetch.mock.calls.map(([url]) => url.pathname)).toEqual(["/404"]);
});

it("passes POST / on to the static files", async () => {
  const fetch = vi.fn(
    async (_request: Request) => new Response(null, { status: 405 }),
  );
  const response = await worker.request(
    "/",
    { method: "POST" },
    { ASSETS: { fetch } },
  );
  expect(response.status).toBe(405);
  expect(
    fetch.mock.calls.map(([{ method, url }]) => [
      method,
      new URL(url).pathname,
    ]),
  ).toEqual([["POST", "/"]]);
});
