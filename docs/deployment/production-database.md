# Production Database

The production database runs on [Neon PostgreSQL](https://neon.tech/) with [Cloudflare Hyperdrive](https://developers.cloudflare.com/hyperdrive/) providing connection pooling.

## Neon Setup

1. Create a Neon project at [console.neon.tech](https://console.neon.tech/) (or via [referral](https://get.neon.com/HD157BR))
2. Create separate databases for staging and production (or use Neon branching)
3. Create the [least-privilege app role](../database/index.md#database-roles) Hyperdrive connects as: `app_staging` in the staging database, `app_production` in production, with different passwords. Postgres roles span databases, so one shared role would let staging's credential open production
4. Save the owner's **unpooled** connection string, the one without `-pooler`, for [migrations](#running-migrations): `postgresql://user:pass@host/dbname?sslmode=require`

## Hyperdrive Configuration

Hyperdrive is provisioned via Terraform. The module in `infra/modules/cloudflare/` creates one configuration per environment, with query caching [turned off](../database/index.md#connection-architecture). The [infrastructure setup](https://github.com/kriasoft/react-starter-kit/blob/main/infra/README.md#setup) takes the app role's credentials and Neon's unpooled host, and gives you the ID to bind in `apps/api/wrangler.jsonc`. The host is unpooled because Hyperdrive is itself the pool, and a second one would compete for the same connection budget. Hyperdrive opens up to `origin_connection_limit` connections and may briefly exceed it, so leave headroom in the database's `max_connections`.

See [Database: Connection Architecture](../database/index.md#connection-architecture) for how application code uses the binding.

## API Placement

By default, the API worker runs near the visitor. A request runs its queries one at a time, so the round trips to the database add up. An optional [placement hint](https://developers.cloudflare.com/workers/configuration/placement/) runs the API near the database instead, which shortens them but adds a forwarding hop for distant visitors.

Whether it pays off depends on your requests: those with several queries can get much faster, while the rest gain little or get slower.

To turn it on, uncomment `placement` next to the production Hyperdrive ID in `apps/api/wrangler.jsonc` and set your region. A Neon host names it: `ep-example.us-east-2.aws.neon.tech` is `aws:us-east-2`.

- Unlike `hyperdrive`, `placement` is inherited by `env.staging`. If staging's database is in another region, set its own there, or `{ "mode": "off" }` for none.
- Set it only on the API worker, the only one that queries the database. On `site`, it would move the home page away from the visitor.
- Prefer a region to `"mode": "smart"`, which needs steady traffic from several locations before it moves anything.
- The region is a latency hint, not a data residency guarantee: Cloudflare picks the data center.

After deploying, check where the API ran:

```bash
curl -s -o /dev/null -D - https://example.com/api/health | grep -i cf-placement
```

`remote-ORD` means the request was forwarded to Chicago (the suffix is an airport code), and `local-` that it was not. Without placement there is no header, though Cloudflare says it may drop it altogether.

Then compare response times with and without placement, from where your users are, on the requests your app makes most. Keep it only if they improve. The health check makes no queries, so it shows the cost for requests that gain nothing.

## Running Migrations

Migrations run directly against Neon (not through Hyperdrive). Run `bun db:migrate:staging` or `bun db:migrate:production`. Each command reads only its own file – `.env.staging.local` or `.env.production.local` – and fails if that file is missing or does not define `DATABASE_URL`, rather than falling back to another environment's connection string. See [Database: Migrations](../database/migrations.md) for the full workflow.

> [!WARNING]
> Review the SQL in `packages/db/migrations/` before applying it to production. Those files are generated during development with `bun db:generate` and committed, so the exact statements are visible in the pull request that introduced them.

## Database Performance

Neon suspends idle compute after a period of inactivity, so the first request after a quiet spell pays a cold start. Expect it on staging and on low-traffic production deployments before attributing the latency to Hyperdrive or the worker.

The shipped tables already index `organizationId` on `member` and `invitation`. Do the same on your own tenant-scoped tables: every scoped query filters on that column, so a missing index there costs more than anywhere else in the schema.
