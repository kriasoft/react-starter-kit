# Container Image

The API also runs as a Bun server in a container, for hosts other than Cloudflare Workers. It serves the same routes as the API worker, from `apps/api/server.ts`. Serve it under `/api` on the origin set in `APP_ORIGIN`: the SPA calls the API and sends its auth cookies same-origin.

## Build

```bash
bun api:build:docker # tags api:latest
```

The build runs inside Docker, so it needs no install or build on the host. The image holds Bun, the bundled `server.js` and its source map, so stack traces name source files, and runs as the unprivileged `bun` user. The build context is every workspace manifest plus `apps/api` and `packages`, subject to the exclusions in `.dockerignore`. Those cover common local state and credential files, not every possible name, so keep secrets out of those trees. A file the build needs from elsewhere must be added there.

## Run

```bash
docker run --rm -p 127.0.0.1:8080:8080 \
  -e ENVIRONMENT=production \
  -e APP_NAME=Example \
  -e APP_ORIGIN=https://example.com \
  -e RESEND_EMAIL_FROM=noreply@example.com \
  -e BETTER_AUTH_SECRET \
  -e RESEND_API_KEY \
  -e DATABASE_URL \
  api:latest
```

`-e NAME` without a value passes the variable through from your shell, so secrets stay out of the command line and shell history. `BETTER_AUTH_SECRET` must be random, at least 32 characters, and the same across restarts and replicas, or every session is signed out; generate one with `openssl rand -base64 32`.

The variables are the worker's (`envSchema` in `apps/api/lib/env.ts`), plus:

| Variable | Default | Notes |
| --- | --- | --- |
| `DATABASE_URL` | – | Required. The [app role](/database/#database-roles)'s credential, not the owner's that migrations use. Names a host and a database; a socket goes in `host`, as in `postgres:///app?host=/cloudsql/project:region:instance` |
| `PORT` | `8080` |  |
| `DATABASE_POOL_MAX` | `5` | Connections per process. Replicas times this must stay under the database's limit |

`ENVIRONMENT` must be `staging` or `production`: `development` logs OTP codes and turns off rate limiting. `APP_ORIGIN` must be a canonical origin such as `https://example.com`: no trailing slash, path or default port. The server checks these variables, and rejects a half-configured Stripe or Google integration, before it starts listening. It does not check that the database or the external credentials work.

The image does not run migrations. Apply them first, as for the workers: see [Production Database](/deployment/production-database).

`GET /api/health` shows only that the server answers. It does not query Postgres or any external service.

## Differences from the Worker

- **Connection pool.** One pool for the process, instead of one connection per request. Inside a `db.transaction()` callback, a query through `db` instead of `tx` [runs outside the transaction](/database/queries#transactions) whenever another connection is free, rather than failing.
- **Timeouts.** Bun's idle timeout is off, so a slow request is not cut off. Set request and idle-connection limits on the proxy or platform in front.
- **Shutdown.** On `SIGTERM` or `SIGINT` the server refuses new connections, lets requests in flight finish, then closes the pool; a second signal exits at once. The host's grace period is the deadline: 10 seconds by default on Docker and Cloud Run, but some hosts default to none, so check yours.
- **Rate limiting.** Counters live in each process's memory, so each replica limits separately.

## Client IP

::: warning

The auth rate limiter reads the client address only from `cf-connecting-ip` (`advanced.ipAddress` in `apps/api/lib/auth.ts`). Accept traffic only from a proxy that overwrites that header on every request, as Cloudflare does, or set `ipAddressHeaders` to a header your proxy overwrites. A client-supplied value that reaches the server lets the client pick its own limit. Without the header, all clients share one limit per path and process.

:::

## CI

The `container` job in `ci.yml` builds the image, runs it against a migrated Postgres, signs in anonymously, calls a protected procedure with the session cookie, and checks that the container exits with status 0 after `docker stop`. It runs beside the build job, and does not gate the Worker deploys. See [CI/CD](/deployment/ci-cd).
