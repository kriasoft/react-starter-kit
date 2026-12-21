# Context & Middleware

Every tRPC procedure receives a context object (`ctx`) with request-scoped resources. The middleware chain builds this context before any procedure runs.

## TRPCContext

Defined in `apps/api/lib/context.ts`, the context provides:

| Field | Type | Description |
| --- | --- | --- |
| `req` | `Request` | The incoming HTTP request |
| `info` | `CreateHTTPContextOptions["info"]` | tRPC request metadata (headers, connection info) |
| `db` | [`Database`](/database/#importing-schemas) | Drizzle client, connected through Hyperdrive |
| `session` | `AuthSession \| null` | Authenticated session from Better Auth |
| `user` | `AuthUser \| null` | Authenticated user data |
| `res?` | `Response` | Optional HTTP response from Hono context |
| `resHeaders?` | `Headers` | Response headers (for setting cookies, etc.) |
| `env` | `Env` | Environment variables and secrets |

## How Context is Constructed

Context is created per-request in the tRPC fetch adapter (`apps/api/lib/app.ts`):

```ts
app.use("/api/trpc/*", (c) => {
  return fetchRequestHandler({
    req: c.req.raw,
    router: appRouter,
    endpoint: "/api/trpc",
    async createContext({ req, resHeaders, info }) {
      const db = c.get("db");
      const auth = c.get("auth");

      if (!db) throw new Error("Database not available in context");
      if (!auth)
        throw new Error("Authentication service not available in context");

      const sessionData = await auth.api.getSession({
        headers: req.headers,
      });

      return {
        req,
        res: c.res,
        resHeaders,
        info,
        env: c.env,
        db,
        session: sessionData?.session ?? null,
        user: sessionData?.user ?? null,
      };
    },
    batching: { enabled: true },
  });
});
```

The `db` and `auth` values come from the Hono middleware layer (set in `worker.ts`). The tRPC context adds session resolution on top.

## Middleware Chain

The Worker entrypoint (`worker.ts`) applies middleware in order:

```txt
Request
  │
  ├── errorHandler          ← catches all unhandled errors
  ├── notFoundHandler       ← returns 404 JSON for unmatched routes
  │
  ├── secureHeaders()       ← standard API security headers (no CSP by default)
  ├── requestId()           ← sets X-Request-Id (incoming, CF-Ray or UUID)
  ├── logger()              ← logs request method, path, status, duration
  │
  ├── context init          ← creates db and auth; sets on Hono context
  │
  └── app.ts routes
        ├── /api/auth/*     ← Better Auth (session resolved internally)
        └── /api/trpc/*     ← tRPC (session resolved in createContext)
```

::: info

The `protectedProcedure` middleware (defined in `lib/trpc.ts`) adds another layer within tRPC. It checks that `session` and `user` are non-null and narrows their types – procedures using `protectedProcedure` never need null checks. See [Procedures](./procedures#protectedprocedure).

:::

## Request ID

Hono's `requestId()` keeps a valid incoming `X-Request-Id` and calls the generator only when there is none. The Worker's generator (`worker.ts`) uses the Cloudflare Ray ID, falling back to a UUID; the development server (`dev.ts`) uses Hono's default UUID:

```ts
export function requestIdGenerator(c: Context): string {
  return c.req.header("cf-ray") ?? crypto.randomUUID();
}
```

The middleware sets the `X-Request-Id` response header, and the HTTP and tRPC error handlers prefix their logs with the ID.
