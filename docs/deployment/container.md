# Container Image

The API also runs as a Bun server in a container, for hosts other than Cloudflare Workers. It serves the same routes as the API worker, from `apps/api/server.ts`. Serve it under `/api` on the origin set in `APP_ORIGIN`: the SPA calls the API and sends its auth cookies same-origin.

## Build

```bash
bun api:build:docker # tags api:latest
```

The build runs inside Docker, so it needs no install or build on the host. The image holds Bun and a single bundled `server.js`, and runs as the unprivileged `bun` user. `.dockerignore` is an allow-list: a new file the build reads must be added to it.

## Run

```bash
docker run --rm -p 127.0.0.1:8080:8080 \
  -e ENVIRONMENT=production \
  -e APP_NAME=Example \
  -e APP_ORIGIN=https://example.com \
  -e BETTER_AUTH_SECRET=... \
  -e RESEND_API_KEY=... \
  -e RESEND_EMAIL_FROM=noreply@example.com \
  -e DATABASE_URL=postgres://user:password@host/database \
  api:latest
```

The variables are the worker's (`envSchema` in `apps/api/lib/env.ts`), plus:

| Variable | Default | Notes |
| --- | --- | --- |
| `DATABASE_URL` | – | Required. The app role's credential, not the owner's that migrations use; see [Database Roles](/database/#database-roles) |
| `PORT` | `8080` |  |
| `DATABASE_POOL_MAX` | `5` | Connections per process. Replicas times this must stay under the database's limit |

`ENVIRONMENT` must be `staging` or `production`: `development` logs OTP codes and turns off rate limiting. A missing or invalid variable, or a half-configured Stripe or Google integration, stops the server at startup with a message naming it.

The image does not run migrations. Apply them first, as for the workers: see [Production Database](/deployment/production-database).

## Differences from the Worker

- **Connection pool.** One pool for the process, instead of one connection per request. Inside a `db.transaction()` callback, a query through `db` instead of `tx` [runs outside the transaction](/database/queries#transactions) whenever another connection is free, rather than failing.
- **Timeouts.** The server sets no request timeout of its own; configure one on the platform in front.
- **Shutdown.** On `SIGTERM` the server refuses new connections, lets requests in flight finish, then closes the pool. The platform's grace period, 10 seconds on Docker and Cloud Run, is the deadline.
- **Rate limiting.** Counters live in each process's memory, so each replica limits separately.

## Client IP

::: warning

The auth rate limiter reads the client address only from `cf-connecting-ip` (`advanced.ipAddress` in `apps/api/lib/auth.ts`). If clients reach the server directly, they can forge that header and get a fresh limit on every request. Behind a proxy that does not set it, all clients share one limit. Either run behind a proxy that overwrites `cf-connecting-ip`, as Cloudflare does, or set `ipAddressHeaders` to the header your proxy overwrites, and accept traffic only from that proxy.

:::

## CI

The `container` job in `ci.yml` builds the image, runs it against a migrated Postgres, signs in anonymously, calls a protected procedure with the session cookie, and checks that `docker stop` ends with exit code 0. See [CI/CD](/deployment/ci-cd).
