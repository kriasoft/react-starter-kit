/**
 * Edge router: serves the marketing site, forwards the rest.
 *
 * Routes "/" based on the auth-hint cookie:
 * - Set to "1": proxy to app (the SPA checks the session with the API)
 * - Otherwise: serve marketing site
 *
 * See docs/adr/0001-auth-hint-cookie.md
 *
 * Marketing pages and static files are served before this worker runs, so it sees
 * only the paths that have none, and those in `run_worker_first`.
 */

import { getOrganizationSlugError } from "@repo/core";
import { Hono } from "hono";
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
  "onboarding",
  "settings",
  "signup",
  "unsubscribe",
] as const;

/**
 * Answers from the marketing site, with `pages/404.astro` for a missing page.
 *
 * Not `not_found_handling` in `wrangler.jsonc`: together with a list in
 * `run_worker_first` it answers every path without a file before this worker
 * runs, `/login` and the other app paths included.
 */
async function serveMarketing(request: Request, assets: Fetcher) {
  const response = await assets.fetch(request);
  if (response.status !== 404) return response;

  // Without `.html`, which would redirect. The page itself comes with a 200.
  const page = await assets.fetch(new URL("/404", request.url));
  return new Response(page.body, { status: 404, headers: page.headers });
}

const app = new Hono<{ Bindings: Env }>();

// API proxy. Keep it a `fetch()` to the default entrypoint: Cloudflare ignores
// the API's `placement` for RPC methods and named entrypoints.
app.all("/api/*", (c) => c.env.API_SERVICE.fetch(c.req.raw));

// Match each exact path and its slash-delimited children. A bare `/${path}*`
// also matches shared prefixes such as `/settings.php`, which would get the app's
// SPA fallback instead of a 404.
for (const path of APP_PATHS) {
  app.all(`/${path}`, (c) => c.env.APP_SERVICE.fetch(c.req.raw));
  app.all(`/${path}/*`, (c) => c.env.APP_SERVICE.fetch(c.req.raw));
}

// Home page: route based on the auth-hint cookie
// __Host-auth (HTTPS) or auth (HTTP dev) – see docs/adr/0001-auth-hint-cookie.md
app.on(["GET", "HEAD"], "/", async (c) => {
  const hasAuthHint =
    getCookie(c, "__Host-auth") === "1" || getCookie(c, "auth") === "1";

  const upstream = await (hasAuthHint ? c.env.APP_SERVICE : c.env.ASSETS).fetch(
    c.req.raw,
  );

  // Prevent caching – response varies by auth state
  const headers = new Headers(upstream.headers);
  headers.set("Cache-Control", "private, no-store");
  headers.set("Vary", "Cookie");

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
});

// What can be an organization's URL, such as `/acme/settings`, goes to the app, which
// alone can tell whether it is one. Only the first segment counts, so a missing
// `/acme/report.pdf` gets the app too. The rest gets the marketing site's 404: a
// file name or a reserved word as the first segment, such as `/wp-login.php` or
// `/pricing/typo`. See docs/adr/0020-organization-urls.md.
app.all("*", async (c) => {
  if (getOrganizationSlugError(c.req.path.split("/")[1])) {
    return serveMarketing(c.req.raw, c.env.ASSETS);
  }

  const upstream = await c.env.APP_SERVICE.fetch(c.req.raw);
  // The app answers 200 for any path, and nothing here is for search engines
  const response = new Response(upstream.body, upstream);
  response.headers.set("X-Robots-Tag", "noindex");
  return response;
});

export default app;
