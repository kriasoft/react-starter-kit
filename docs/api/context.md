# Context & Middleware

Every tRPC procedure receives a context object (`ctx`) with request-scoped resources. The middleware chain builds this context before any procedure runs.

## TRPCContext

Defined in `apps/api/lib/context.ts`, the context provides:

| Field | Type | Description |
| --- | --- | --- |
| `req` | `Request` | The incoming HTTP request |
| `info` | `CreateHTTPContextOptions["info"]` | tRPC request metadata (headers, connection info) |
| `db` | [`Database`](../database/index.md#importing-schemas) | Drizzle client from the [entry point](./index.md#entry-points) |
| `session` | `AuthSession \| null` | Authenticated session from Better Auth |
| `user` | `AuthUser \| null` | Authenticated user data |
| `res?` | `Response` | Optional HTTP response from Hono context |
| `resHeaders?` | `Headers` | Response headers (for setting cookies, etc.) |
| `env` | `Env` | Environment variables and secrets |

## How Context is Constructed

Context is created per-request in the tRPC fetch adapter (`apps/api/lib/app.ts`):

```ts
routes.use("/api/trpc/*", (c) => {
  return fetchRequestHandler({
    req: c.req.raw,
    router: appRouter,
    endpoint: "/api/trpc",
    async createContext({ req, resHeaders, info }) {
      const sessionData = await c.get("auth").api.getSession({
        headers: req.headers,
        // Left to `/api/auth/get-session`. The renewed cookie would be lost here, and
        // the next refresh is a day away.
        query: { disableRefresh: true },
      });

      return {
        req,
        res: c.res,
        resHeaders,
        info,
        env: c.env,
        db: c.get("db"),
        session: sessionData?.session ?? null,
        user: sessionData?.user ?? null,
      };
    },
    batching: { enabled: true },
  });
});
```

The `db` and `auth` values come from the `init` callback each entry point passes to `createApp()`, so both are always set. The tRPC context adds session resolution on top.

## Middleware Chain

`createApp()` in `lib/app.ts` applies the same middleware for every entry point, in order:

```txt
Request
  │
  ├── errorHandler          ← catches all unhandled errors
  ├── notFoundHandler       ← returns 404 JSON for unmatched routes
  │
  ├── secureHeaders()       ← standard API security headers (no CSP by default)
  ├── requestId()           ← sets X-Request-Id (incoming, CF-Ray or UUID)
  ├── accessLog             ← route pattern or encoded tRPC path, no query
  ├── timing()              ← Server-Timing header, /api/trpc/* only
  │
  ├── init                  ← the entry point's db and auth, set on Hono context
  │
  └── routes
        ├── /api/auth/*     ← Better Auth (session resolved internally)
        └── /api/trpc/*     ← tRPC (session resolved in createContext)
```

> [!NOTE]
> The `protectedProcedure` middleware (defined in `lib/trpc.ts`) adds another layer within tRPC. It checks that `session` and `user` are non-null and narrows their types – procedures using `protectedProcedure` never need null checks. See [Procedures](./procedures.md#protectedprocedure).

## Request ID

Hono's `requestId()` keeps a valid incoming `X-Request-Id` and calls the generator when it is missing or invalid. The generator, in `lib/middleware.ts`, uses the Cloudflare Ray ID, falling back to a UUID:

```ts
export function requestIdGenerator(c: Context): string {
  return c.req.header("cf-ray") ?? crypto.randomUUID();
}
```

The middleware sets the `X-Request-Id` response header, and the HTTP and tRPC error handlers prefix their logs with the ID.
