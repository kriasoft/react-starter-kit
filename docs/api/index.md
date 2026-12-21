---
outline: [2, 3]
---

# API Overview

The API server (`apps/api/`) runs as a Cloudflare Worker and handles all backend logic: authentication, data access, and billing webhooks. It combines two frameworks:

- **[Hono](https://hono.dev/)** – lightweight HTTP router for auth endpoints, webhooks, and health checks
- **[tRPC](https://trpc.io/)** – typed procedures for application-owned operations

Hono composes the HTTP routes and middleware. tRPC provides the typed contract for application-owned procedures. They share the same Worker and middleware stack.

Better Auth owns its own endpoints under `/api/auth/*` – sessions, organizations and the Stripe plugin. Those are called through its client, not wrapped in procedures, so tRPC covers what this application owns rather than everything the browser calls.

## How the Worker is Wired

The API has two entrypoints – one for production (Cloudflare Workers) and one for local development (Bun):

| File | Runtime | Description |
| --- | --- | --- |
| `worker.ts` | Cloudflare Workers | Production entrypoint |
| `server.ts` | Bun | [Container image](/deployment/container) entrypoint |
| `dev.ts` | Bun | Local dev server via `wrangler` platform proxy |

All three share one structure:

```
createApp(init)
  ├── errorHandler, notFoundHandler
  ├── secureHeaders()
  ├── requestId()
  ├── accessLog
  ├── init → db, auth
  └── routes
        ├── GET  /api          → API info (JSON)
        ├── GET  /api/health   → health check
        ├── *    /api/auth/*   → Better Auth handler
        └── *    /api/trpc/*   → tRPC fetch adapter
```

`createApp()` in `lib/app.ts` builds this stack. Each entry point supplies only `db` and `auth`, and owns their lifetime:

```ts
// apps/api/worker.ts
export default createApp<CloudflareEnv>((c) => {
  const db = createDb(c.env.HYPERDRIVE.connectionString);
  return { db, auth: createAuth(db, c.env) };
});
```

## Endpoints

| Path | Method | Handler | Description |
| --- | --- | --- | --- |
| `/` | GET | Hono | Redirects to `/api` |
| `/api` | GET | Hono | API metadata (name, version, endpoints) |
| `/api/health` | GET | Hono | Health check – returns `{ status, timestamp }` |
| `/api/auth/*` | GET, POST | Better Auth | Authentication routes ([docs](https://www.better-auth.com/docs/api-reference)) |
| `/api/trpc/*` | \* | tRPC | Type-safe RPC – application-owned queries and mutations |

## tRPC Router

The root router merges domain-specific sub-routers:

```ts
// apps/api/lib/app.ts
const appRouter = router({
  billing: billingRouter,
  config: configRouter,
});
```

Each sub-router lives in `routers/` and exports a single router instance. See [Procedures](./procedures) for details on adding your own.

## Project Structure

```bash
apps/api/
├── worker.ts              # Cloudflare Workers entrypoint
├── server.ts              # Bun server, for the container image
├── dev.ts                 # Local dev server (Bun)
├── index.ts               # Types the app's tRPC client imports
├── lib/
│   ├── app.ts             # Routes, tRPC router, and createApp
│   ├── auth.ts            # Better Auth configuration
│   ├── context.ts         # TRPCContext and HonoEnv types
│   ├── db.ts              # Drizzle ORM database factory
│   ├── email.ts           # Resend email utilities
│   ├── env.ts             # Environment contract and inferred type
│   ├── middleware.ts      # Error and 404 handlers, request ID, access log
│   ├── plans.ts           # Subscription plan limits
│   └── trpc.ts            # tRPC init, procedures, error formatter
├── routers/
│   ├── billing.ts         # Subscription queries
│   ├── billing.test.ts    # Billing router tests
│   └── config.ts          # Public deployment capabilities
└── wrangler.jsonc         # Cloudflare Workers config
```

## Calling the API from the Frontend

The frontend app (`apps/app/`) calls `@trpc/client` from TanStack Query options. The tRPC client is configured in `apps/app/lib/trpc.ts`:

```ts
export const trpcClient = createTRPCClient({
  router: routerType<AppRouter>(),
  links,
});
```

Components never call `trpcClient` directly. Each concern gets a module in `apps/app/lib/queries/` that owns its cache key and freshness rules, so a key cannot be spelled two different ways in two components:

```ts
// apps/app/lib/queries/billing.ts
export function billingQueryOptions(activeOrgId?: string | null) {
  return queryOptions({
    queryKey: ["billing", "subscription", activeOrgId ?? null] as const,
    queryFn: () => trpcClient.billing.subscription.query(),
  });
}
```

See [State & Data Fetching](/frontend/state) for the component side.
