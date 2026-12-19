# Database

The `db/` workspace manages the data layer with [Drizzle ORM](https://orm.drizzle.team/) and [Neon PostgreSQL](https://neon.tech/). In production, [Cloudflare Hyperdrive](https://developers.cloudflare.com/hyperdrive/) pools the connections.

## Workspace Structure

```bash
db/
├── schema/             # Table definitions and relations
├── migrations/         # Auto-generated SQL migrations
├── seeds/              # Seed data scripts
├── scripts/            # Utilities (seed runner, export)
├── drizzle.config.ts   # Drizzle Kit configuration
├── testing.ts          # createTestDatabase() – PGlite for tests
└── index.ts            # Re-exports schema, DatabaseSchema and Database types
```

Schema files are organized by domain – one file per entity group (e.g., `user.ts` contains the user, session, identity, and verification tables). All tables are re-exported from `schema/index.ts`, and that barrel is the only file Drizzle Kit reads: a table missing from it is invisible to `bun db:generate`, which then reports no changes rather than an error.

## Connection Architecture

The API worker connects to Neon through the `HYPERDRIVE` binding. Hyperdrive pools the connections. Its query cache is turned off: it isn't invalidated on write, so a session or role check could read a stale row. Cache in TanStack Query instead, or with `Cache-Control` on public responses.

The client is exposed in [tRPC context](/api/context) as `ctx.db`, and Better Auth uses the same one:

```ts
// apps/api/lib/db.ts (simplified)
export function createDb(connectionString: string) {
  const pool = new Pool({ connectionString, max: 1 });
  return drizzle(pool, { schema, casing: "snake_case" });
}
```

With `max: 1`, a request's queries run one at a time, including those from batched tRPC calls.

The driver is [node-postgres](https://node-postgres.com/) (`pg`). Don't replace it with postgres.js: Cloudflare [doesn't support](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-drivers-and-libraries/drizzle-orm/) that driver with Drizzle over Hyperdrive.

::: info

In development, the API and the `db:*` commands share one connection string, `DATABASE_URL`. Wrangler's `getPlatformProxy()` emulates the Hyperdrive binding and connects straight to Postgres, without Hyperdrive's pooling. All requests share one client.

:::

## Database Roles

The starter connects with one role, which is fine locally and worth splitting before production. Two roles per environment, with different jobs:

| Role | Used by | Privileges |
| --- | --- | --- |
| the database owner | Drizzle Kit (`DATABASE_URL`) | Owns every table; applies migrations |
| `app_{environment}` | Hyperdrive, so every Worker query | `SELECT`/`INSERT`/`UPDATE`/`DELETE` only |

The app role holds no DDL privileges – it cannot create, alter or drop anything, temporary tables included – so the schema only ever changes through a migration run with the owner credential. A SQL-injection bug that reaches the database can still read and write rows, but it cannot drop a table or add one to hide in.

`CONNECT` is revoked from `PUBLIC` on the database as well. Postgres grants it to everyone by default, so on a Neon project holding both environments a leaked staging credential could otherwise open the production database.

`db/scripts/grant-app-role.sql` creates the role and its grants, including the default privileges that cover tables future migrations add. It is idempotent, covers schema `public` only, and never rotates an existing password:

```bash
psql "$DATABASE_URL" -f db/scripts/grant-app-role.sql \
  -v role=app_staging -v password='...'
```

Run it as the owner: `ALTER DEFAULT PRIVILEGES` binds to whoever runs it, so any other runner leaves the next migration's tables unreachable by the app. The script checks that rather than trusting it, because Postgres answers a `REVOKE` the caller is not entitled to make with a warning and a successful exit – the wrong runner would otherwise report a role that looks provisioned with none of the boundary around it. It also refuses a role name that already exists with privileges of its own, since it only ever grants.

The app connection string is what Hyperdrive gets – see [Production Database](/deployment/production-database) – while `DATABASE_URL` keeps the owner credential for migrations.

## Commands

Run from the repo root. Some take a `:staging` or `:production` suffix to target another environment – see [Environment Targeting](#environment-targeting) for which, and why the rest do not.

| Command            | Description                                         |
| ------------------ | --------------------------------------------------- |
| `bun db:generate`  | Generate migration SQL from schema changes          |
| `bun db:migrate`   | Apply migrations; create a local database if needed |
| `bun db:push`      | Push schema directly (skips migration files)        |
| `bun db:studio`    | Open Drizzle Studio browser UI                      |
| `bun db:seed`      | Run seed scripts                                    |
| `bun db:check`     | Check generated migration history for conflicts     |
| `bun db:export`    | Export database via pg_dump to `db/backups/`        |
| `bun db:typecheck` | Run TypeScript type-checking on the `db/` workspace |

## Environment Targeting

Database commands target development. Only the `:staging` and `:production` variants select another environment, by setting `DATABASE_ENV`; `ENVIRONMENT` and `NODE_ENV` have no effect. Development cascades through env files, first value wins, and an exported value beats both:

```
.env.local  →  .env
```

A hosted `DATABASE_URL` is the exception: commands without a suffix refuse one that is exported in the shell, because it may be left over from work on production. Set your hosted development database in `.env.local`. The same applies to a database in another container, such as `db:5432`. In CI, for example with a preview database, write the file first:

```bash
printf 'DATABASE_URL=%s\n' "$DATABASE_URL" > .env.local
bun db:migrate
```

`bun db:migrate` creates the database if it is missing and local; a hosted one must already exist.

Staging and production do not cascade. `bun db:migrate:production` reads `.env.production.local` and only that file, and those values override anything already exported. If the file is missing the command fails instead of falling through, so an environment-named command can never end up on another environment's database.

Not every command has `:staging` and `:production` variants, by design:

| Command | Remote variants | Why |
| --- | --- | --- |
| `db:migrate`, `db:studio`, `db:export` | Yes | Applying migrations, inspecting and backing up are real remote operations |
| `db:seed` | `:staging` only | Seeds create test accounts – they have no business in production |
| `db:generate` | No | Reads the schema and existing migrations; it never connects to a database |
| `db:push` | No | Syncs schema without a migration file – prototyping only, never deployed |

The `DATABASE_URL` variable must be a valid `postgres://` or `postgresql://` connection string.

`db:push` is enforced local, not merely documented as local. `db/scripts/guard-push.ts` resolves the same `DATABASE_URL` the command would use and refuses any host outside loopback, because `push` infers a schema change and applies it in place – against a database holding real rows that is a migration nobody reviewed, and it will drop a column, and its data, to make the shapes agree. The committed `.env` points at `localhost`, but the moment `.env.local` carries a hosted branch the dangerous thing becomes the easy thing.

```bash
ALLOW_REMOTE_DB_PUSH=1 bun db:push
```

That is the deliberate way past it, for a remote database that is genuinely disposable. Reaching for it by habit means it has stopped being a control.

There is deliberately no `test` environment. Tests run against [PGlite](/testing#database-tests) in-process, so they never resolve a connection string.

See [Environment Variables](/getting-started/environment-variables) for full details.

## Importing Schemas

The `@repo/db` package exports three entry points:

```ts
import * as schema from "@repo/db"; // full schema + type exports
import { user, session } from "@repo/db/schema"; // individual tables
import { createTestDatabase } from "@repo/db/testing"; // test database
```

The root entry also exports `Database`, the schema-bound client type:

```ts
import type { Database } from "@repo/db";

async function findMembership(db: Database, userId: string, orgId: string) {
  return db.query.member.findFirst({
    where: (m, { and, eq }) =>
      and(eq(m.userId, userId), eq(m.organizationId, orgId)),
  });
}
```

It names the schema, not the driver – node-postgres over Hyperdrive in production, PGlite in tests – so a helper written against it works in both without a cast.
