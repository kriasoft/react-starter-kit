# Production Database

The production database runs on [Neon PostgreSQL](https://neon.tech/) with [Cloudflare Hyperdrive](https://developers.cloudflare.com/hyperdrive/) providing connection pooling.

## Neon Setup

1. Create a Neon project at [console.neon.tech](https://console.neon.tech/) (or via [referral](https://get.neon.com/HD157BR))
2. Create separate databases for staging and production (or use Neon branching)
3. Copy the connection strings – you'll need them for Hyperdrive and migrations

The connection string format: `postgresql://user:pass@host/dbname?sslmode=require`

## Hyperdrive Configuration

Hyperdrive is provisioned via Terraform. The module in `infra/modules/cloudflare/` splits the connection string into the fields Hyperdrive stores, and creates one configuration per environment, with query caching [turned off](/database/#connection-architecture):

```bash
# Provision Hyperdrive for staging
bun infra:staging apply
```

Give Hyperdrive Neon's **unpooled** connection string – the host without `-pooler`. Hyperdrive is itself the pool, and a second one would compete for the same connection budget. Hyperdrive opens up to `origin_connection_limit` connections and may briefly exceed it, so leave headroom in the database's `max_connections`.

Use the [least-privilege app role](/database/#database-roles) in that string, not the owner. Hyperdrive holds the credential every Worker query runs under, and the app has no reason to be able to alter the schema; migrations keep the owner credential in `DATABASE_URL`.

Then copy the ID into the matching environment block of `apps/api/wrangler.jsonc`:

```bash
bun infra:staging output -raw hyperdrive_id
```

See [Database: Connection Architecture](/database/#connection-architecture) for how application code uses the binding.

## Running Migrations

Migrations run directly against Neon (not through Hyperdrive). The `packages/db/` workspace provides environment-specific commands:

```bash
# Staging
bun db:migrate:staging

# Production
bun db:migrate:production
```

Each command reads only its own file – `.env.staging.local` or `.env.production.local` – and fails if that file is missing or does not define `DATABASE_URL`, rather than falling back to another environment's connection string. See [Database: Migrations](/database/migrations) for the full workflow.

::: warning

Review the SQL in `packages/db/migrations/` before applying it to production. Those files are generated during development with `bun db:generate` and committed, so the exact statements are visible in the pull request that introduced them.

:::

## Database Performance

Neon suspends idle compute after a period of inactivity, so the first request after a quiet spell pays a cold start. Expect it on staging and on low-traffic production deployments before attributing the latency to Hyperdrive or the worker.

The shipped tables already index `organizationId` on `member` and `invitation`. Do the same on your own tenant-scoped tables: every scoped query filters on that column, so a missing index there costs more than anywhere else in the schema.
