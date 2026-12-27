# Production Database

The production database runs on [Neon PostgreSQL](https://neon.tech/) with [Cloudflare Hyperdrive](https://developers.cloudflare.com/hyperdrive/) providing connection pooling.

## Neon Setup

1. Create a Neon project at [console.neon.tech](https://console.neon.tech/) (or via [referral](https://get.neon.com/HD157BR))
2. Create one database for staging and one for production. Do not make one a Neon branch of the other: a branch copies the roles with their passwords, so staging's credential would open production
3. For each database, save the owner's **unpooled** connection string, the one without `-pooler`, as `DATABASE_URL` in `.env.staging.local` or `.env.production.local`, for [migrations](#running-migrations): `postgresql://user:pass@host/dbname?sslmode=require`

## Hyperdrive Configuration

The API worker reaches each database through its own Hyperdrive configuration, which signs in as a [least-privilege app role](../database/index.md#database-roles). One command creates both. Roles span databases in Postgres, so each environment has its own: with a shared one, staging's credential would open production.

You need `psql`, the `DATABASE_URL` from the step above, your own [worker name prefix](./index.md#deployment-checklist), and Wrangler signed in with `bun wrangler login`. If Wrangler can use several accounts, the command lists them: run `export CLOUDFLARE_ACCOUNT_ID=<account-id>` with the one you deploy to. An API token instead of the login needs **Account → Hyperdrive → Edit**.

**1. Look first.** This changes nothing, and prints the account, the database and what it would create:

```bash
bun hyperdrive:staging
```

**2. Create them:**

```bash
bun hyperdrive:staging --apply
```

**3. Paste the ID it prints** into the `HYPERDRIVE` binding in `apps/api/wrangler.jsonc`: staging's is under `env.staging`, production's at the top level.

Once staging works, sign-in included, do the same with `bun hyperdrive:production`. To see an ID again, run the command without `--apply`.

- **Query caching is off.** Cloudflare caches query results by default, and a write does not invalidate them, so a session or role check could [read a stale row](../database/index.md#connection-architecture). The command refuses a configuration that has it on.
- **The host is unpooled.** Hyperdrive is itself the pool, and a second one would compete for the same connections.
- **The connection limit is 20**, the most the Workers Free plan allows. Raise it within [your plan's limit](https://developers.cloudflare.com/hyperdrive/platform/limits/) with `bun wrangler hyperdrive update <id> --origin-connection-limit <n>`. Hyperdrive may briefly exceed it, so leave headroom in the database's `max_connections`.
- **The password is random and never shown or stored.** Neither side returns it, so if a run stops halfway, the way out is a new one: the error says when to add `--reset-password`.

[Terraform](./cloudflare.md#infrastructure-with-terraform) can manage the same configuration instead.

### Rotate the Password

```bash
bun hyperdrive:staging --apply --reset-password
```

This changes the password in Postgres, then in Hyperdrive. New database connections fail in between, usually for a moment. If the second part fails, they keep failing until you solve the problem it prints and run the command again. The ID stays the same, so nothing needs a deploy. Afterwards, sign in to the app to check that the API reaches its database.

If Terraform manages the configuration, [rotate through Terraform](https://github.com/kriasoft/react-starter-kit/blob/main/infra/README.md#making-changes) instead, or its next apply restores the old password.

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
