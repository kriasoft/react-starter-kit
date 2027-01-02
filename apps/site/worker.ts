/**
 * Edge router: serves the marketing site, forwards the rest.
 *
 * Routes "/" based on the auth-hint cookie:
 * - Set to "1": proxy to app (the SPA checks the session with the API)
 * - Otherwise: serve marketing site
 *
 * "/home" serves the homepage to those with the hint, and redirects others to "/".
 *
 * See docs/adr/0001-auth-hint-cookie.md
 *
 * Marketing pages and static files are served before this worker runs, so it sees
 * only the paths that have none, and those in `run_worker_first`.
 */

import { getOrganizationSlugError } from "@repo/shared";
import { type Context, Hono } from "hono";
import { getCookie } from "hono/cookie";

interface Env {
  ASSETS: Fetcher;
  APP_SERVICE: Fetcher;
  API_SERVICE: Fetcher;
}

/**
 * Paths forwarded to the app worker.
 *
 * Keep route entries in sync with the app-owned top-level routes under
 * `apps/app/routes/`. Missing entries 404 on a direct request, even though
 * client-side navigation still works. Organization URLs have their own route below.
 *
 * `/` is handled below using the auth hint. Everything under `apps/site/pages/`
 * is marketing-owned and must not appear here. `apps/app/lib/edge-routing.test.ts`
 * checks both rules.
 */
const APP_PATHS = [
  "_app", // Vite build output (JS, CSS, assets)
  "invite",
  "login",
  "oauth",
  "onboarding",
  "settings",
  "signup",
  "unsubscribe",
] as const;

const app = new Hono<{ Bindings: Env }>();

// API proxy. Keep it a `fetch()` to the default entrypoint: Cloudflare ignores
// the API's `placement` for RPC methods and named entrypoints.
app.all("/api/*", (c) => c.env.API_SERVICE.fetch(c.req.raw));

// The endpoint for AI assistants, and where they look for the metadata of it and of its
// authorization server. The API answers 404 while MCP is off. Other well-known paths
// are the site's.
app.all("/mcp", (c) => c.env.API_SERVICE.fetch(c.req.raw));
app.all("/.well-known/oauth-protected-resource/mcp", (c) =>
  c.env.API_SERVICE.fetch(c.req.raw),
);
app.all("/.well-known/oauth-authorization-server/api/auth", (c) =>
  c.env.API_SERVICE.fetch(c.req.raw),
);

// `/login/*` also matches `/login` itself, but not `/login.php`, which gets a 404
for (const path of APP_PATHS) {
  app.all(`/${path}/*`, (c) => c.env.APP_SERVICE.fetch(c.req.raw));
}

/** `__Host-auth` (HTTPS) or `auth` (HTTP dev), see docs/adr/0001-auth-hint-cookie.md */
const hasAuthHint = (c: Context) =>
  getCookie(c, "__Host-auth") === "1" || getCookie(c, "auth") === "1";

/** For an answer that depends on the auth hint */
function uncached(upstream: Response) {
  const response = new Response(upstream.body, upstream);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Vary", "Cookie");
  return response;
}

// Hono answers HEAD with GET routes
app.get("/", async (c) => {
  const service = hasAuthHint(c) ? c.env.APP_SERVICE : c.env.ASSETS;
  return uncached(await service.fetch(c.req.raw));
});

// The static files answer other methods with a 405
app.all("/", (c) => c.env.ASSETS.fetch(c.req.raw));

// The homepage for signed-in users, whose `/` is the app. Others have it at `/`, its
// canonical address. Cannot loop: `/` never redirects here.
app.get("/home", async (c) => {
  if (!hasAuthHint(c)) {
    return uncached(c.redirect(`/${new URL(c.req.url).search}`, 302));
  }
  return uncached(await c.env.ASSETS.fetch(new URL("/", c.req.url)));
});

// As the static files do for pages
app.get("/home/", (c) => c.redirect(`/home${new URL(c.req.url).search}`, 307));

// What can be an organization's URL, such as `/acme/settings`, goes to the app, which
// alone can tell whether it is one. Only the first segment counts, so a missing
// `/acme/report.pdf` gets the app too. The rest gets the marketing site's 404: a
// file name or a reserved word as the first segment, such as `/wp-login.php` or
// `/pricing/typo`. See docs/adr/0020-organization-urls.md.
app.all("*", async (c) => {
  if (getOrganizationSlugError(c.req.path.split("/")[1])) {
    // `pages/404.astro`, which comes with a 200. `/404.html` would redirect.
    // Not `not_found_handling`: see `wrangler.jsonc`.
    const page = await c.env.ASSETS.fetch(new URL("/404", c.req.url));
    return new Response(page.body, { status: 404, headers: page.headers });
  }

  const upstream = await c.env.APP_SERVICE.fetch(c.req.raw);
  // The app answers 200 even if there is no such organization, and none of its pages
  // are for search engines
  const response = new Response(upstream.body, upstream);
  response.headers.set("X-Robots-Tag", "noindex");
  return response;
});

export default app;
