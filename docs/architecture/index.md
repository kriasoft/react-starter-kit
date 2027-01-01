# Architecture Overview

React Starter Kit runs on three Cloudflare Workers connected by [service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/). A single domain receives all traffic – the **site** worker routes each request to the right destination without any cross-worker public URLs.

## Request Flow

```mermaid
sequenceDiagram
    participant Browser
    participant Site as Site Worker
    participant App as App Worker
    participant API as API Worker
    participant DB as Neon PostgreSQL

    Browser->>Site: GET /
    alt auth-hint cookie is 1
        Site->>App: service binding
        App-->>Site: SPA
    else otherwise
        Site-->>Browser: marketing page
    end

    Browser->>Site: GET /settings
    Site->>App: service binding
    App-->>Site: SPA assets

    Browser->>Site: POST /api/trpc/billing.subscription
    Site->>API: service binding
    API->>DB: Hyperdrive
    DB-->>API: query result
    API-->>Site: JSON response
    Site-->>Browser: JSON response
```

## Workers

| Worker | Workspace | Purpose | Needs Node.js compatibility |
| --- | --- | --- | :-: |
| **site** | `apps/site` | Marketing site + edge router – receives all traffic, routes to app/api | No |
| **app** | `apps/app` | SPA static assets (React, TanStack Router) | No |
| **api** | `apps/api` | Hono server – tRPC, Better Auth, webhooks | Yes |

### Site Worker

The site worker is the only worker attached to a public hostname (`example.com`). It decides where each request goes:

- `/api/*`, and `/mcp` with its two `/.well-known/` paths for [MCP clients](../recipes/mcp-server.md) – forwarded to the API worker
- The SPA paths listed in `APP_PATHS` (`/invite`, `/login`, `/signup`, `/onboarding`, `/settings`, `/unsubscribe`) and `/_app/*` – forwarded to the app worker
- `/` – routed by [auth hint cookie](#auth-hint-cookie) (app if its value is `1`, marketing site if not)
- Marketing pages and static files – served from the site worker's own assets
- What else can be an [organization's URL](../auth/organizations.md#urls), such as `/acme/settings` – forwarded to the app worker
- Everything else – the marketing site's 404

```ts
// apps/site/worker.ts (simplified)
app.all("/api/*", (c) => c.env.API_SERVICE.fetch(c.req.raw));

// Exact path plus descendants – never a bare prefix, which would send
// /settings.php to the SPA fallback. `apps/app/lib/edge-routing.test.ts`
// checks this list against the route files.
for (const path of APP_PATHS) {
  app.all(`/${path}`, (c) => c.env.APP_SERVICE.fetch(c.req.raw));
  app.all(`/${path}/*`, (c) => c.env.APP_SERVICE.fetch(c.req.raw));
}

app.on(["GET", "HEAD"], "/", async (c) => {
  const hasAuthHint =
    getCookie(c, "__Host-auth") === "1" || getCookie(c, "auth") === "1";
  const upstream = await (hasAuthHint ? c.env.APP_SERVICE : c.env.ASSETS).fetch(
    c.req.raw,
  );
  // ...
});
```

### App Worker

Serves the SPA bundle. A small script, `apps/app/worker.ts`, answers the paths that match no file: with `index.html`, enabling client-side routing via TanStack Router, or with a 404 for a missing bundle under `/_app/`.

It is accessed only through service bindings from the site worker.

### API Worker

Runs the Hono HTTP server. Each request gets its own database client and Better Auth instance. See [API entry points](../api/index.md#entry-points) for the middleware chain.

Primary endpoints:

| Path          | Handler                                                |
| ------------- | ------------------------------------------------------ |
| `/api/auth/*` | Better Auth (login, signup, sessions, OAuth callbacks) |
| `/api/trpc/*` | tRPC procedures (batching enabled)                     |
| `/api`        | API info (name, version, endpoint list)                |
| `/api/health` | Health check                                           |

## Service Bindings

Service bindings let workers call each other directly over Cloudflare's internal network – no HTTP round-trip through the public internet.

```jsonc
// apps/site/wrangler.jsonc
"services": [
  { "binding": "APP_SERVICE", "service": "example-app" },
  { "binding": "API_SERVICE", "service": "example-api" }
]
```

> [!WARNING]
> Service bindings are **non-inheritable** in Wrangler – they must be declared in every environment block. An environment without them still deploys, with only a warning, but the site worker can then reach neither the app nor the API.

Naming convention: `<project>-<worker>-<env>` (e.g. `example-api-staging`). See [Edge > Service Bindings](./edge.md#service-bindings) for the full per-environment config.

## Database Connection

The API worker connects to [Neon PostgreSQL](https://neon.tech) through [Cloudflare Hyperdrive](https://developers.cloudflare.com/hyperdrive/), a connection pool between Workers and your database. Every request context exposes the client as `db`. See [Database](../database/index.md) for schema and query patterns.

## Auth Hint Cookie

The `/` route serves two different experiences – a marketing page for visitors and the app for signed-in users. The site worker needs a fast signal to choose without owning auth logic.

**How it works:** The API worker sets, renews and clears a lightweight `__Host-auth=1` cookie together with the session cookie. The site worker checks only that its value is `1` – it never validates sessions. A match routes the request to the app worker; otherwise the worker serves the marketing page.

This cookie is a **routing hint only**, not a security boundary. A false positive (stale cookie) results in one extra redirect to `/login` – the API validates the real session.

> [!NOTE]
> In local development the cookie is named `auth` (HTTP), since browsers reject the `__Host-` prefix without HTTPS.

See [ADR-0001](../adr/0001-auth-hint-cookie.md) for the full decision record and [Sessions & Protected Routes](../auth/sessions.md) for the auth flow.

## Environments

| Environment | Runtime | Domain | Database | Command |
| --- | --- | --- | --- | --- |
| Development | Vite/Astro/Bun | `localhost:5173` | `DATABASE_URL` | `bun dev` |
| Staging | `*-staging` | `staging.example.com` | Staging | `bun deploy:staging` |
| Production | `*` (no suffix) | `example.com` | Production | `bun deploy:production` |

Staging and production each have their own database, Hyperdrive binding and service bindings. In local development, the API connects straight to Postgres, and Vite proxies API requests to the Bun server.

## Build Order

There is none: `packages/*` export TypeScript source, so each app's bundler compiles what it imports and the apps build independently. See [ADR-0008](../adr/0008-workspace-layout.md).

## Key Invariants

- The **API worker is the sole authority** for authentication and data access – the site worker never validates sessions or queries the database.
- Only the **site worker** has public routes. App and API workers are accessed exclusively through service bindings.
- **Service bindings are non-inheritable** – every Wrangler environment must declare its own bindings.
- The auth hint cookie is a **routing optimization**, not a security mechanism.
- The API worker is the only worker that needs Node.js compatibility.
