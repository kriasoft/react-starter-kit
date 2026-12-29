# Database Layer

Database layer using [Drizzle ORM](https://orm.drizzle.team/) and PostgreSQL ([Neon](https://neon.tech/)) via Cloudflare Hyperdrive.

[Documentation](https://reactstarter.com/database/) | [Schema](https://reactstarter.com/database/schema) | [Migrations](https://reactstarter.com/database/migrations) | [Testing](https://reactstarter.com/testing)

## Structure

```bash
packages/db/
├── schema/             # Table definitions
├── relations.ts        # Relations between tables, for db.query
├── migrations/         # Auto-generated migration files
├── seeds/              # Test users and an example organization
├── scripts/            # Seed, dump, database setup, migration guard, app role SQL
├── drizzle.config.ts   # Drizzle configuration
├── testing.ts          # createTestDatabase() – PGlite for tests
└── package.json        # DB-only scripts and deps
```

## Environment

- In development, `DATABASE_URL` comes from `.env.local`, then `.env`, in the repo root. [Environment Targeting](https://reactstarter.com/database/#environment-targeting) explains when a value exported in the shell applies.
- Commands target development. Each script that connects sets `DATABASE_ENV` itself, so an exported value cannot redirect it. There is no `test` environment – Vitest runs database tests on in-process PGlite.

## Commands

From the repo root:

| Command | Purpose |
| --- | --- |
| `bun db:generate` | Generate migration from schema changes |
| `bun db:migrate` | Run pending migrations; creates a missing local database |
| `bun db:push` | Sync schema without a migration (disposable databases only) |
| `bun db:studio` | Open Drizzle Studio |
| `bun db:seed` | Add [test users and an organization](https://reactstarter.com/database/seeding) |
| `bun db:drop` | Drop a linked worktree's own database, [before the worktree is removed](https://reactstarter.com/getting-started/worktrees#remove-a-worktree) |
| `bun db:check` | Check migrations of parallel branches for conflicts |
| `bun db:dump` | Dump the schema with `pg_dump` to `packages/db/backups/` |

`migrate`, `studio` and `dump` also take `:staging` or `:production`; `seed` takes `:staging`. These read only `.env.<environment>.local`, override anything already exported, and fail if that file is missing. For example, `bun db:migrate:production`.

`generate` and `check` never touch a database, and `push` skips migration files, so it is for local prototyping only. `seed` stops at `:staging` because the seeds create test users.

## Changing the Schema

In a project built from the kit, follow [Migrations](https://reactstarter.com/database/migrations). To change the kit itself, follow [Database schema changes](https://github.com/kriasoft/react-starter-kit/blob/main/.github/CONTRIBUTING.md#database-schema-changes) instead, because it keeps a single migration.

## Importing Schemas

```typescript
import { member, schema, user, type Database } from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
```

`Database` is the schema-bound client type, independent of the driver – node-postgres in production, PGlite in tests.

## Testing

`createTestDatabase()` boots PGlite (Postgres in WebAssembly) and applies `migrations/`, so tests use a Postgres engine with no server to start:

```typescript
const { db, reset, close } = await createTestDatabase();

afterAll(close);
beforeEach(reset);
```

See [Testing](https://reactstarter.com/testing) for the full guide.

## ID Generation

Primary keys use application-generated prefixed IDs (e.g. `usr_ght4k2jxm7pqbv01`) via `$defaultFn()`: `newAuthId(model)` for Better Auth models and `newId("project")` for domain tables, with a recognizable prefix of 3 to 12 letters that no other table uses. See `packages/db/schema/id.ts` for the prefix map.
