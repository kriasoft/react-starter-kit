# API Overview

The API (`apps/api/`) handles all backend logic: authentication, data access, and billing webhooks. It runs as a Cloudflare Worker, or as a Bun server in a [container image](../deployment/container.md). It combines two frameworks:

- **[Hono](https://hono.dev/)** – lightweight HTTP router for auth endpoints, webhooks, and health checks
- **[tRPC](https://trpc.io/)** – typed procedures for application-owned operations

Hono composes the HTTP routes and middleware. tRPC provides the typed contract for application-owned procedures. They share one middleware stack.

Better Auth owns its own endpoints under `/api/auth/*` – sessions, organizations and the Stripe plugin. Those are called through its client, not wrapped in procedures, so tRPC covers what this application owns rather than everything the browser calls.

## Entry Points

| File | Runtime | Description |
| --- | --- | --- |
| `worker.ts` | Cloudflare Workers | Default deployment |
| `server.ts` | Bun | [Container image](../deployment/container.md) entrypoint |
| `dev.ts` | Bun | Local dev server via `wrangler` platform proxy |

All three share one structure:

```
createApp(init)
  ├── errorHandler, notFoundHandler
  ├── secureHeaders()
  ├── requestId()
  ├── accessLog
  ├── timing() on /api/trpc/*
  ├── init → db, auth
  └── routes
        ├── GET       /api         → API info (JSON)
        ├── GET       /api/health  → health check
        ├── GET, POST /api/auth/*  → Better Auth handler
        └── *         /api/trpc/*  → tRPC fetch adapter
```

`createApp()` in `lib/app.ts` builds this stack. Each entry point passes an `init` that returns `db` and `auth`, and owns their lifetime:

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
  account: accountRouter,
  billing: billingRouter,
  config: configRouter,
  emailSuppression: emailSuppressionRouter,
  invitation: invitationRouter,
});
```

Each sub-router lives in `routers/` and exports a single router instance. See [Procedures](./procedures.md) for details on adding your own.

## Project Structure

```bash
apps/api/
├── worker.ts              # Cloudflare Workers entrypoint
├── server.ts              # Bun server, for the container image
├── dev.ts                 # Local dev server (Bun)
├── index.ts               # Types the app's tRPC client imports
├── lib/
│   ├── account-deletion.ts # Deleting one's own account
│   ├── app.ts             # Routes, tRPC router, and createApp
│   ├── auth.ts            # Better Auth configuration
│   ├── context.ts         # TRPCContext and HonoEnv types
│   ├── db.ts              # Drizzle ORM database factory
│   ├── email.ts           # Resend email utilities
│   ├── email-suppression.ts # Optional emails turned off by category
│   ├── end-subscription.ts # Ending a subscription early
│   ├── env.ts             # Environment contract and inferred type
│   ├── invitations.ts     # Invitation rules on top of Better Auth
│   ├── last-owner.ts      # Keeps an owner in every organization
│   ├── membership.ts      # Role lookup behind every tenant check
│   ├── middleware.ts      # Error and 404 handlers, request ID, access log
│   ├── organization-hooks.ts # Naming and deletion rules on top of Better Auth
│   ├── plans.ts           # Which plan an organization has
│   ├── rate-limit.ts      # Limits on emails and anonymous auth requests
│   ├── stripe.ts          # Stripe config, paid plans and checkout rules
│   ├── subscription-sync.ts # Subscriptions as Stripe has them, from webhooks
│   └── trpc.ts            # tRPC init, procedures, error formatter
├── mcp/                   # MCP server for AI assistants, off by default
│   ├── tools/             # One file per tool
│   ├── clients.ts         # Registering an assistant
│   ├── endpoint.ts        # The HTTP handler of /mcp
│   ├── grants.ts          # What a user has allowed an assistant
│   └── oauth.ts           # Consent and tokens, through Better Auth
├── routers/
│   ├── account.ts         # What goes with a deleted account
│   ├── billing.ts         # Subscriptions
│   ├── billing.test.ts    # Billing router tests
│   ├── config.ts          # Public deployment capabilities
│   ├── email-suppression.ts # Unsubscribe links
│   ├── invitation.ts      # Invitation lists
│   └── mcp.ts             # Connected assistants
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

Components never call `trpcClient` directly. Each concern gets a module in `apps/app/lib/queries/` that owns its cache key and freshness rules, so a key cannot be spelled two different ways in two components.

See [Query Modules](../frontend/state.md#query-modules) for an example, and the rest of that page for the component side.
