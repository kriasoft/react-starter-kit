## Schema Conventions

- Every new table file must be re-exported from `schema/index.ts`. `drizzle.config.ts` points at that barrel rather than the directory, so an unexported table is invisible to `db:generate`, which reports no changes instead of failing.
- Define tables with `snakeCase.table()`, never `pgTable()`: it maps camelCase keys to snake_case columns. Pass a name to `unique()`: the API matches some constraints by name, and Drizzle's default can change.
- Primary keys use application-generated prefixed IDs: `newAuthId(model)` for Better Auth models and `newId("project")` for domain tables, with a recognizable prefix of 3 to 12 letters that no other table uses. See `schema/id.ts` for the prefix map. The exceptions are `email_limit`, keyed by what it counts, and `email_suppression`, keyed by address and category.
- Timestamps: `timestamp({ withTimezone: true, mode: "date" })`. Every table has `createdAt` (`.defaultNow().notNull()`) and `updatedAt` (`.defaultNow().$onUpdate(() => new Date()).notNull()`).
- `member.role` ("owner", "admin", "member") and `invitation.status` are free `text`, not pgEnum – avoids fragile coupling with Better Auth's values.
- All relations are in `relations.ts`, one `defineRelations()` for the whole schema. Better Auth reads related rows through them (`advanced.database.joins`). Name a `one` relation after its model, such as `user`, and a `many` relation after its model plus `s`, such as `invitations`; a missing or misnamed one fails the request.
- `organization.metadata` is `text`, not JSONB – Better Auth handles serialization.
- Migrations differ by role. The starter kit itself keeps a single one, `migrations/20250629114941_init/`, and regenerates it: contributors changing its schema follow `.github/CONTRIBUTING.md`. In a project generated from it, they are append-only: never edit, delete or rename one that is on `main`.
- Migrations of parallel branches merge as they are, so don't regenerate or rename yours after a merge. Run `bun db:check`: if it reports a conflict, follow "From main" in `docs/database/migrations.md`. Generating again from the final schema loses what the steps in between did to existing rows, so carry over your SQL. Never remove a migration that a shared database may have run: ask. Never use `--fix-conflicts`, which it suggests and which deletes those of `main` too. For kit updates, or when `db:migrate` refuses, follow the same page. See `docs/adr/0021-kit-and-project-migrations.md`.
- When a change could be a rename, `db:generate` without a terminal writes nothing, exits with 2 and prints the `--hints` to pass. A `create` hint drops the old table or column with its data, so ask unless the task says which one it is. After renaming a column's key, search the code for the old one: `.values()` and `.set()` ignore unknown keys, and TypeScript can miss one in a variable or a spread.
- A column that holds personal data goes in `docs/security/personal-data.md`, in the same change.

## Extended Fields (beyond Better Auth defaults)

- **Passkey:** `lastUsedAt` (security audits), `deviceName` (user-friendly label) and `platform` ("platform" | "cross-platform") are reserved; nothing writes them.
- **Invitation:** `acceptedAt`/`rejectedAt` are reserved for application hooks; Better Auth updates `status` but does not populate them.

## Indexes and Constraints

- Every foreign key column gets an index: `{table}_{column}_idx`. Foreign keys use `onDelete: "cascade"`, except `sessionId` of the OAuth tokens, which uses `"set null"`: a client keeps its access after sign-out. In a table of an organization, a reference to the user who created a row uses `"set null"`, or deleting their account deletes the row (`docs/adr/0025-account-deletion.md`).
- Composite uniques: `member(userId, organizationId)`, `invitation(organizationId, email)` where `status = 'pending'`, `account(providerId, accountId)`, `oauth_consent(clientId, userId, referenceId)`, `oauth_client_resource(clientId, resourceId)`.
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
- `migrate` then runs `scripts/ensure-database.ts`, which creates a missing database only if it is local, starts the default server in Docker if nothing listens there (`scripts/local-postgres.ts`) and explains the usual setup failures (`scripts/setup-error.ts`). The `:staging` and `:production` variants skip it.
- `drop` runs `scripts/drop-database.ts`, which repeats the check with `--linked`, so it refuses outside a linked worktree, also when called directly.
- Every `migrate` variant runs `scripts/guard-migrate.ts` before Drizzle Kit. It refuses a database that ran another version of a migration, or ran it under another name, because Drizzle would skip or repeat it. It can't recognize one that was both renamed and edited.
- **`push` refuses a non-local `DATABASE_URL`** (`scripts/guard-push.ts`), because reshaping in place is an unreviewed migration that can drop a column and its data. `ALLOW_REMOTE_DB_PUSH=1` overrides it for a disposable database.
- `scripts/create-app-role.sql` creates the least-privilege role Hyperdrive should use in staging and production. `scripts/hyperdrive.ts` at the root runs it; run it by hand for the container or OpenTofu.
- Development loads `.env.local` → `.env`, first value wins, and an exported value beats both, except that a non-local `DATABASE_URL` is refused unless it matches the files. The local API uses the same order without that check. Staging and production load only `.env.{DATABASE_ENV}.local`, override exported values, and throw if it is absent.
