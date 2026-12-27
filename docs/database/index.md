# Database

The `packages/db/` workspace manages the data layer with [Drizzle ORM](https://orm.drizzle.team/) and [Neon PostgreSQL](https://neon.tech/). On Workers, [Cloudflare Hyperdrive](https://developers.cloudflare.com/hyperdrive/) pools the connections; the [container image](../deployment/container.md) keeps its own pool.

## Workspace Structure

```bash
packages/db/
├── schema/             # Table definitions
├── relations.ts        # Relations between tables, for db.query
├── migrations/         # Auto-generated SQL migrations
├── seeds/              # Seed data scripts
├── scripts/            # Seed, dump, database setup, migration guard
├── drizzle.config.ts   # Drizzle Kit configuration
├── testing.ts          # createTestDatabase() – PGlite for tests
└── index.ts            # Re-exports schema, relations and the Database type
```

Schema files are organized by domain – one file per entity group (e.g., `user.ts` contains the user, session, account, and verification tables). All tables are re-exported from `schema/index.ts`, and that barrel is the only file Drizzle Kit reads: a table missing from it is invisible to `bun db:generate`, which then reports no changes rather than an error.

## Connection Architecture

The API worker connects to Neon through the `HYPERDRIVE` binding. Hyperdrive pools the connections. Its query cache is turned off: it isn't invalidated on write, so a session or role check could read a stale row. Cache in TanStack Query instead, or with `Cache-Control` on public responses.

The client is exposed in [tRPC context](../api/context.md) as `ctx.db`, and Better Auth uses the same one:

```ts
// apps/api/lib/db.ts (simplified)
export function createDb(connectionString: string, { max = 1 } = {}) {
  const pool = new Pool({ connectionString, max });
  return drizzle({ client: pool, relations });
}
```

With `max: 1`, a request's queries run one at a time, including those from batched tRPC calls. The [container image](../deployment/container.md) instead shares one pool across requests, five connections by default.

The driver is [node-postgres](https://node-postgres.com/) (`pg`). Don't replace it with postgres.js: Cloudflare [doesn't support](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-drivers-and-libraries/drizzle-orm/) that driver with Drizzle over Hyperdrive.

> [!NOTE]
> In development, the API and the `db:*` commands share one connection string, `DATABASE_URL`. Wrangler's `getPlatformProxy()` emulates the Hyperdrive binding and connects straight to Postgres, without Hyperdrive's pooling. All requests share one client.

## Database Roles

The starter connects with one role, which is fine locally and worth splitting before production. Two roles per environment, with different jobs:

| Role | Used by | Privileges |
| --- | --- | --- |
| the database owner | Drizzle Kit and the `db:*` commands | Owns every table; applies migrations |
| `app_{environment}` | Hyperdrive, or the [container image](../deployment/container.md) | `SELECT`/`INSERT`/`UPDATE`/`DELETE` only |

The app role holds no DDL privileges – it cannot create, alter or drop anything, temporary tables included – so the schema only ever changes through a migration run with the owner credential. A SQL-injection bug that reaches the database can still read and write rows, but it cannot drop a table or add one to hide in.

`CONNECT` is revoked from `PUBLIC` on the database as well. Postgres grants it to everyone by default, so on a Neon project holding both environments a leaked staging credential could otherwise open the production database.

`packages/db/scripts/create-app-role.sql` creates the role and its grants, including the default privileges that cover tables future migrations add. It is idempotent, covers schema `public` only, and never rotates an existing password. [`bun hyperdrive:*`](../deployment/production-database.md#hyperdrive-configuration) runs it for you. Run it yourself for the [container](../deployment/container.md), or if Terraform manages Hyperdrive, with the owner's unpooled connection string and a password you generate. While it runs, other processes on your machine can see its arguments, both credentials included:

```bash
psql "${OWNER_URL:?is empty}" -f packages/db/scripts/create-app-role.sql \
  -v role=app_staging -v password="${APP_PASSWORD:?is empty}"
```

Run it as the owner: `ALTER DEFAULT PRIVILEGES` binds to whoever runs it, so any other runner leaves the next migration's tables unreachable by the app. The script checks that rather than trusting it, because Postgres answers a `REVOKE` the caller is not entitled to make with a warning and a successful exit – the wrong runner would otherwise report a role that looks provisioned with none of the boundary around it. It also refuses a role name that already exists with privileges of its own, since it only ever grants.

The app role's name and password go to Hyperdrive, or to the container inside its `DATABASE_URL`. The `DATABASE_URL` the migration commands read keeps the owner credential.

## Commands

Run from the repo root. Some take a `:staging` or `:production` suffix to target another environment – see [Environment Targeting](#environment-targeting) for which, and why the rest do not.

| Command           | Description                                          |
| ----------------- | ---------------------------------------------------- |
| `bun db:generate` | Generate migration SQL from schema changes           |
| `bun db:migrate`  | Apply migrations; create a local database if needed  |
| `bun db:push`     | Push schema directly (skips migration files)         |
| `bun db:studio`   | Open Drizzle Studio browser UI                       |
| `bun db:seed`     | Run seed scripts                                     |
| `bun db:drop`     | Drop a linked worktree's own database                |
| `bun db:check`    | Check migrations of parallel branches for conflicts  |
| `bun db:dump`     | Dump database with pg_dump to `packages/db/backups/` |

## Environment Targeting

Database commands target development. Only the `:staging` and `:production` variants select another environment. Each script that connects sets `DATABASE_ENV` itself, so an exported `DATABASE_ENV`, `ENVIRONMENT` or `NODE_ENV` cannot redirect it. Development cascades through env files, first value wins, and an exported value beats both:

```
.env.local  →  .env
```

The exception is a non-local `DATABASE_URL`: commands without a suffix refuse one that only the shell defines, because it may be left over from work on production. Set a hosted development database, or one in another container such as `db:5432`, in `.env.local`. In CI, for example with a preview database, write the file first:

```bash
printf 'DATABASE_URL=%s\n' "$DATABASE_URL" > .env.local
bun db:migrate
```

`bun db:migrate` creates the database if it is missing and local; a hosted one must already exist. If the default server isn't running, it [starts one in Docker](../getting-started/quick-start.md#set-up-the-database).

In a linked worktree, every development database command that connects checks that the block names a local database with the worktree's suffix and refuses an exported `DATABASE_URL` that differs from the block. See [Worktrees](../getting-started/worktrees.md).

Staging and production do not cascade. `bun db:migrate:production` reads `.env.production.local` and only that file, and those values override anything already exported. If the file is missing the command fails instead of falling through, so an environment-named command can never end up on another environment's database.

Not every command has `:staging` and `:production` variants, by design:

| Command | Remote variants | Why |
| --- | --- | --- |
| `db:migrate`, `db:studio`, `db:dump` | Yes | Applying migrations, inspecting and backing up are real remote operations |
| `db:seed` | `:staging` only | Seeds create test users – they have no business in production |
| `db:generate`, `db:check` | No | They work on the schema and migration files, and never connect to a database |
| `db:drop` | No | [Removes a worktree's database](../getting-started/worktrees.md#remove-a-worktree), and refuses any other |
| `db:push` | No | Syncs schema without a migration file – prototyping only, never deployed |

The `DATABASE_URL` variable must be a valid `postgres://` or `postgresql://` connection string.

`db:push` refuses a non-local `DATABASE_URL`, even one set in `.env.local` (`packages/db/scripts/guard-push.ts`). It applies inferred changes in place, with no migration to review, and can drop a column and its data. For a remote database that is disposable, override the check:

```bash
ALLOW_REMOTE_DB_PUSH=1 bun db:push
```

There is deliberately no `test` environment. Tests run against [PGlite](../testing.md#database-tests) in-process, so they never resolve a connection string.

See [Environment Variables](../getting-started/environment-variables.md) for full details.

## Importing Schemas

The `@repo/db` package exports the schema, and a test database:

```ts
import { schema, session, user } from "@repo/db"; // full schema, or individual tables
import { createTestDatabase } from "@repo/db/testing"; // test database
```

The root entry also exports `Database`, the schema-bound client type:

```ts
import type { Database } from "@repo/db";

function findUserByEmail(db: Database, email: string) {
  return db.query.user.findFirst({
    where: { email },
  });
}
```

It names the schema, not the driver – node-postgres in the API, PGlite in tests – so a helper written against it works in both without a cast.
