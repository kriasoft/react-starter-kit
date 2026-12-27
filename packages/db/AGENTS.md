## Schema Conventions

- Every new table file must be re-exported from `schema/index.ts`. `drizzle.config.ts` points at that barrel rather than the directory, so an unexported table is invisible to `db:generate`, which reports no changes instead of failing.
- Drizzle `casing: "snake_case"` – use camelCase in TypeScript, columns map to snake_case in DB.
- Primary keys use application-generated prefixed IDs: `newAuthId(model)` for Better Auth models and `newId("xxx")` for domain tables. See `schema/id.ts` for the prefix map. The exceptions are `email_limit`, keyed by what it counts, and `email_suppression`, keyed by address and category.
- Timestamps: `timestamp({ withTimezone: true, mode: "date" })`. Every table has `createdAt` (`.defaultNow().notNull()`) and `updatedAt` (`.defaultNow().$onUpdate(() => new Date()).notNull()`).
- `member.role` ("owner", "admin", "member") and `invitation.status` are free `text`, not pgEnum – avoids fragile coupling with Better Auth's values.
- Better Auth reads related rows through Drizzle relations (`advanced.database.joins`). Name a `one` relation after its model, such as `user`, and a `many` relation after its model plus `s`, such as `invitations`; a missing or misnamed one fails the request.
- `organization.metadata` is `text`, not JSONB – Better Auth handles serialization.
- Migrations differ by role. The starter kit itself keeps a single `0000_init.sql` and regenerates it: contributors changing its schema follow `.github/CONTRIBUTING.md`. In a project generated from it, they are append-only: never edit, delete or reorder one that is on `main`. When a merge brings in schema changes, or `db:migrate` refuses, follow `docs/database/migrations.md`, even if Git reports no conflict. See `docs/adr/0021-kit-and-project-migrations.md`.
- `db:generate` needs a terminal when a change could be a rename. Without one it writes nothing and exits with 0, so check that the file exists.
- A column that holds personal data goes in `docs/security/personal-data.md`, in the same change.

## Extended Fields (beyond Better Auth defaults)

- **Passkey:** `lastUsedAt` (security audits), `deviceName` (user-friendly label), `platform` ("platform" | "cross-platform").
- **Invitation:** `acceptedAt`/`rejectedAt` are reserved for application hooks; Better Auth updates `status` but does not populate them.

## Indexes and Constraints

- Every foreign key column gets an index: `{table}_{column}_idx`. All foreign keys use `onDelete: "cascade"`.
- Composite uniques: `member(userId, organizationId)`, `invitation(organizationId, email)` where `status = 'pending'`, `account(providerId, accountId)`.
- Better Auth keys an account on `(providerId, accountId)` and throws when a lookup matches two rows. Never add an `issuer` column – see the note on `account` in `schema/user.ts`.
- Expiry leaves an invitation `pending`, so it holds the unique slot until `apps/api/lib/invitations.ts` cancels it before a re-invite.
- `session.activeOrganizationId` has an index but no FK constraint (Better Auth design).
- `subscription.referenceId` is an `organization.id`, without an FK: the plugin also allows user IDs, which the API refuses.

## Seeds

- Seeds add what is missing and overwrite nothing, so they are safe to rerun. Give a row a fixed ID, unless it has a unique value that nobody edits, and pass that column as the `target` of `onConflictDoNothing()`. Without a target, a conflict on any other unique column skips the row silently.
- `EXAMPLE_ORGANIZATION_ID` in `seeds/organizations.ts` is the organization to attach tenant data to. Who is in it: `docs/database/seeding.md`.

## Testing

- `createTestDatabase()` from `@repo/db/testing` boots PGlite and applies `migrations/`, so tests run on the schema production receives. No connection string, no service, no `.env.test` – there is deliberately no `test` environment in `drizzle.config.ts`.
- It returns `{ db, reset, close }`. One instance at module scope (`await createTestDatabase()`), `reset()` between tests, `close()` in `afterAll`. `reset()` truncates every table in the schema, derived from the barrel, so a new table is covered automatically.
- Use the test database when behavior depends on query scoping or database constraints. A mocked lookup cannot fail on a wrong `where`. See `docs/testing.md`.
- `Database` (exported from `@repo/db`) is the driver-agnostic client type – node-postgres in production, PGlite in tests. Type parameters and helpers against it, not `NodePgDatabase`. Selected rows, relational queries and `.returning()` stay schema-typed; `execute()` and mutations without `.returning()` resolve to `unknown` (the command result belongs to the driver), and `$client` is not exposed. Add `.returning()` when a write needs to report anything.

## Environment

- Commands target development. `migrate`, `studio` and `dump` also have `:staging` and `:production` variants, `seed` only `:staging`. Each script that connects sets `DATABASE_ENV` itself, so an exported value cannot redirect it – do the same in a new one. `ENVIRONMENT` is the API's runtime mode and has no effect here.
- In a linked worktree, every development script that connects first runs `scripts/worktree.ts --strict` at the root, which writes the worktree's own `DATABASE_URL` to `.env.local` and checks that it is local, has the worktree's suffix and is free of conflicting overrides. The check refuses the four worktree keys in the env files Bun loads in `packages/db`. See `docs/getting-started/worktrees.md`.
- `migrate` then runs `scripts/ensure-database.ts`, which creates a missing database only if it is local, starts the default server in Docker if nothing listens there (`scripts/local-postgres.ts`) and explains the usual setup failures (`scripts/setup-error.ts`). Tests must pass a fake `docker`, never the real one. The `:staging` and `:production` variants skip it.
- `drop` runs `scripts/drop-database.ts`, which repeats the check with `--linked`, so it refuses outside a linked worktree, also when called directly.
- Every `migrate` variant runs `scripts/guard-migrate.ts` before Drizzle Kit. It refuses a database on which Drizzle would skip a migration.
- **`push` refuses a non-local `DATABASE_URL`** (`scripts/guard-push.ts`), because reshaping in place is an unreviewed migration that can drop a column and its data. `ALLOW_REMOTE_DB_PUSH=1` overrides it for a disposable database.
- `scripts/create-app-role.sql` creates the least-privilege role Hyperdrive should use in staging and production. Run it by hand; nothing in the repo does.
- Development loads `.env.local` → `.env`, first value wins, and an exported value beats both, except that a non-local `DATABASE_URL` is refused unless it matches the files. The local API uses the same order without that check. Staging and production load only `.env.{DATABASE_ENV}.local`, override exported values, and throw if it is absent.
