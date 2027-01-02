# Container Image

The API also runs as a Bun server in a container, for hosts other than Cloudflare Workers. It serves the same routes as the API worker, from `apps/api/server.ts`. Serve it under `/api` on the origin set in `APP_ORIGIN`: the SPA calls the API and sends its auth cookies same-origin. The optional [MCP server](../recipes/mcp-server.md#1-turn-it-on) needs three more paths.

## Build

```bash
bun api:build:docker # tags api:latest
# or, without Bun on the host:
docker build --tag api:latest -f apps/api/Dockerfile .
```

Docker installs the dependencies and builds the bundle, so nothing is installed or built on the host. The image holds Bun, the bundled `server.js` and its source map (for readable stack traces), and runs as the unprivileged `bun` user.

The build context is the root `package.json` and `bun.lock`, every workspace manifest, `apps/api` and `packages`. `.dockerignore` excludes common local state and credential files, but not every possible name, so keep secrets out of those trees. To use a file from elsewhere, re-include it in `.dockerignore`.

## Run

```bash
docker run --rm -p 127.0.0.1:8080:8080 \
  -e ENVIRONMENT=production \
  -e APP_NAME=Example \
  -e APP_ORIGIN=https://example.com \
  -e EMAIL_FROM="Example <noreply@example.com>" \
  -e BETTER_AUTH_SECRET \
  -e RESEND_API_KEY \
  -e DATABASE_URL \
  api:latest
```

`-e NAME` without a value passes the variable through from your shell, so secrets stay out of the command line and shell history. `BETTER_AUTH_SECRET` must be random, at least 32 characters, and the same across restarts and replicas, or every session is signed out; generate one with `bun -p "crypto.getRandomValues(new Uint8Array(32)).toHex()"`. Without Bun on the host, put `docker run --rm api:latest` in front of it.

The quotes around `EMAIL_FROM` are for the shell. In a file for `docker run --env-file`, leave them out: Docker would make them part of the value, and the server would refuse it.

The variables are the worker's, plus the ones below (`serverEnvSchema` in `apps/api/lib/env.ts`):

| Variable | Default | Notes |
| --- | --- | --- |
| `DATABASE_URL` | – | Required. The [app role](../database/index.md#database-roles)'s credential, not the owner's that migrations use. Names a host and a database; a socket goes in `host`, as in `postgres:///app?host=/cloudsql/project:region:instance` |
| `PORT` | `8080` |  |
| `DATABASE_POOL_MAX` | `5` | Connections per process. Replicas times this must stay under the database's limit |

`ENVIRONMENT` must be `staging` or `production`: `development` logs OTP codes and turns off rate limiting. `APP_ORIGIN` must be a canonical origin such as `https://example.com`: no trailing slash, path or default port. The server checks these variables, and rejects a half-configured Stripe or Google integration, before it starts listening. It does not check that the database or the external credentials work.

The image does not run migrations. Apply them first, as for the workers: see [Production Database](./production-database.md).

`GET /api/health` shows only that the server answers. It does not query Postgres or any external service.

## Differences from the Worker

- **Location.** The container runs where you deploy it. Use the database's region, or the nearest one if they are on different clouds: each query in a request adds a round trip.
- **Connection pool.** One pool for the process, instead of one connection per request. Inside a `db.transaction()` callback, a query through `db` instead of `tx` [runs outside the transaction](../database/queries.md#transactions) whenever another connection is free, rather than failing.
- **Timeouts.** Bun's idle timeout is off, so a slow request is not cut off. Set request and idle-connection limits on the proxy or platform in front.
- **Shutdown.** On `SIGTERM` or `SIGINT` the server refuses new connections, lets requests in flight finish, then closes the pool; a second signal exits at once. The host's grace period is the deadline: 10 seconds by default on Docker and Cloud Run, but some hosts default to none, so check yours.

## Client IP

> [!WARNING]
> The [sign-in limits](../auth/index.md#rate-limiting) read the client address only from `cf-connecting-ip` (`advanced.ipAddress` in `apps/api/lib/auth.ts`). Accept traffic only from a proxy that overwrites that header on every request, as Cloudflare does, or set `ipAddressHeaders` to a header your proxy overwrites. A client-supplied value that reaches the server lets the client pick its own limit. Without the header, all clients share one limit per endpoint, so a single one can lock everyone else out of email sign-in. The API then logs a warning that starts with `No client address`.

## CI

The `container` job in `ci.yml` builds the image, runs it against a migrated Postgres, signs in with an emailed code that a local stand-in for Resend receives, calls a protected procedure with the session cookie, and checks that the container exits with status 0 after `docker stop`. It runs beside the build job, and does not gate the Worker deploys. See [CI/CD](./ci-cd.md).
