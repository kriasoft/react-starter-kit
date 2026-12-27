# Production Database

The production database runs on [Neon PostgreSQL](https://neon.tech/) with [Cloudflare Hyperdrive](https://developers.cloudflare.com/hyperdrive/) providing connection pooling.

## Neon Setup

1. Create a Neon project at [console.neon.tech](https://console.neon.tech/) (or via [referral](https://get.neon.com/HD157BR))
2. Create separate databases for staging and production (or use Neon branching)
3. For each database, save the owner's **unpooled** connection string, the one without `-pooler`, as `DATABASE_URL` in `.env.staging.local` or `.env.production.local`, for [migrations](#running-migrations): `postgresql://user:pass@host/dbname?sslmode=require`

## Hyperdrive Configuration

The API worker reaches each database through its own Hyperdrive configuration, which signs in as a [least-privilege app role](../database/index.md#database-roles). Create the role and the configuration together, once per environment. The commands below are for staging; for production, change **every** `staging` in them, and use its own connection string. Roles span databases in Postgres, so one shared role would let staging's credential open production.

You need `psql`, and Wrangler signed in to the right account:

```bash
bun wrangler login
bun wrangler whoami
```

If `whoami` lists several accounts, run `export CLOUDFLARE_ACCOUNT_ID=<account-id>` with the one you deploy to. To use an API token instead of `wrangler login`, give it **Account → Hyperdrive → Edit**.

**1. Read the owner's connection string** into your shell. Paste it and press Enter; nothing is shown:

```bash
read -rs OWNER_URL
```

**2. Create the app role** with a random password. Go on only if the output includes `CREATE ROLE`; without it, the role already exists and keeps its old password:

```bash
APP_PASSWORD=$(openssl rand -hex 24) &&
  psql "$OWNER_URL" -f packages/db/scripts/create-app-role.sql \
    -v role=app_staging -v password="$APP_PASSWORD"
```

**3. Create the configuration** in the same shell. Replace `example` with your worker name prefix, and set the host and database name from the connection string:

```bash
bun wrangler hyperdrive create example-staging \
  --origin-scheme postgres \
  --origin-host ep-example.us-east-2.aws.neon.tech \
  --origin-port 5432 \
  --database staging \
  --origin-user app_staging \
  --origin-password "$APP_PASSWORD" \
  --origin-connection-limit 20 \
  --caching-disabled
```

**4. Paste the ID it prints** into the `HYPERDRIVE` binding in `apps/api/wrangler.jsonc`: staging's is under `env.staging`, production's at the top level. To change a setting later, use `bun wrangler hyperdrive update` with this ID, not a second `create`.

Once both environments are done, check with `bun wrangler hyperdrive list` that each ID is under the right name: the deploy rejects one ID used twice, but cannot tell that two are swapped.

- **`--caching-disabled` is required.** Cloudflare caches query results by default, and a write does not invalidate them, so a session or role check could [read a stale row](../database/index.md#connection-architecture).
- **The host must be unpooled.** Hyperdrive is itself the pool, and a second one would compete for the same connections.
- **`--origin-connection-limit`** defaults to more on a paid Workers plan; 20 is the most the Free plan allows. Raise it within [your plan's limit](https://developers.cloudflare.com/hyperdrive/platform/limits/). Hyperdrive may briefly exceed it, so leave headroom in the database's `max_connections`.
- **If step 3 fails, repeat only that step, in the same shell.** Repeating step 2 would generate a password that the existing role does not get. If the shell is gone, or the role existed before, follow steps 1 and 2 of [Rotate the Password](#rotate-the-password) to set a new one, then run step 3 above in that shell.

You never need the password again, so nothing stores it. It also stays out of your shell history, but `psql` and Wrangler take credentials only as arguments here, so other processes on your machine can see them while a command runs. Do not run these steps on a shared host. Close the shell when you are done.

[Terraform](./cloudflare.md#infrastructure-with-terraform) can manage the same configuration instead, if your team wants drift detection and reviewable changes.

### Rotate the Password

Set a new password in Postgres, then give it to Hyperdrive at once: until then, its new connections fail. The ID stays the same, so nothing needs a deploy.

**1. Set the environment's role**, then paste the owner's connection string and press Enter:

```bash
APP_ROLE=app_staging
read -rs OWNER_URL
```

**2. Change it in Postgres.** Go on only if this prints `ALTER ROLE`:

```bash
APP_PASSWORD=$(openssl rand -hex 24) &&
  psql "$OWNER_URL" <<< "ALTER ROLE $APP_ROLE PASSWORD '$APP_PASSWORD'"
```

**3. Give it to Hyperdrive** in the same shell, with the ID of the environment's `HYPERDRIVE` binding. If this fails, repeat only this step:

```bash
bun wrangler hyperdrive update your-hyperdrive-id --origin-password "$APP_PASSWORD"
```

Afterwards, sign in to the app to check that the API reaches its database. If Terraform manages the configuration, [rotate through Terraform](https://github.com/kriasoft/react-starter-kit/blob/main/infra/README.md#making-changes) instead, or its next apply restores the old password.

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
