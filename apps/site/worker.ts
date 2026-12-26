/**
 * Edge router: serves the marketing site, forwards the rest.
 *
 * Routes "/" based on the auth-hint cookie:
 * - Set to "1": proxy to app (the SPA checks the session with the API)
 * - Otherwise: serve marketing site
 *
 * See docs/adr/0001-auth-hint-cookie.md
 */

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
 * `apps/app/routes/`. Missing entries fall through to the marketing site on a
 * direct request, even though client-side navigation still works.
 *
 * `/` is handled below using the auth hint. Everything under `apps/site/pages/`
 * is marketing-owned and must not appear here. `apps/app/lib/edge-routing.test.ts`
 * checks both rules.
 */
const APP_PATHS = [
  "_app", // Vite build output (JS, CSS, assets)
  "invite",
  "login",
  "members",
  "onboarding",
  "settings",
  "signup",
  "unsubscribe",
] as const;

const app = new Hono<{ Bindings: Env }>();

// API proxy. Keep it a `fetch()` to the default entrypoint: Cloudflare ignores
// the API's `placement` for RPC methods and named entrypoints.
app.all("/api/*", (c) => c.env.API_SERVICE.fetch(c.req.raw));

// Match each exact path and its slash-delimited children. A bare `/${path}*`
// also matches shared prefixes such as `/members-only`, which would get the app's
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

// Marketing pages
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
