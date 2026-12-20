## Schema Conventions

- Every new table file must be re-exported from `schema/index.ts`. `drizzle.config.ts` points at that barrel rather than the directory, so an unexported table is invisible to `db:generate`, which reports no changes instead of failing.
- Drizzle `casing: "snake_case"` – use camelCase in TypeScript, columns map to snake_case in DB.
- Primary keys use application-generated prefixed CUID2 IDs: `generateAuthId(model)` for Better Auth models and `generateId("xxx")` for domain tables. See `schema/id.ts` for the prefix map.
- Timestamps: `timestamp({ withTimezone: true, mode: "date" })`. Every table has `createdAt` (`.defaultNow().notNull()`) and `updatedAt` (`.defaultNow().$onUpdate(() => new Date()).notNull()`).
- `identity` table = Better Auth's `account` table, renamed via `account.modelName: "identity"` in auth config.
- `member.role` ("owner", "admin", "member") and `invitation.status` are free `text`, not pgEnum – avoids fragile coupling with Better Auth's values.
- `organization.metadata` is `text`, not JSONB – Better Auth handles serialization.
- Migrations differ by role. A project generated from this kit keeps ordinary migration history – see `docs/database/migrations.md`. The starter kit itself squashes into a single `0000_init.sql`; contributors changing its schema should read `.github/CONTRIBUTING.md` first.

## Extended Fields (beyond Better Auth defaults)

- **Passkey:** `lastUsedAt` (security audits), `deviceName` (user-friendly label), `platform` ("platform" | "cross-platform").
- **Invitation:** `acceptedAt`/`rejectedAt` are reserved for application hooks; Better Auth updates `status` but does not populate them.

## Indexes and Constraints

- Every foreign key column gets an index: `{table}_{column}_idx`. All foreign keys use `onDelete: "cascade"`.
- Composite uniques: `member(userId, organizationId)`, `invitation(organizationId, email)`, `identity(providerId, accountId)`.
- Better Auth keys an identity on `(providerId, accountId)` and throws when a lookup matches two rows. Never add an `issuer` column back – see the note on `identity` in `schema/user.ts`.
- The `invitation` unique is a starter limitation: Better Auth creates a new row for a later invitation, so remove the constraint before supporting re-invites after acceptance, rejection, or cancellation.
- `session.activeOrganizationId` has an index but no FK constraint (Better Auth design).

## Seeds

- Use `onConflictDoNothing()` for idempotent seeds (safe to rerun).

## Testing

- `createTestDatabase()` from `@repo/db/testing` boots PGlite and applies `migrations/`, so tests run on the schema production receives. No connection string, no service, no `.env.test` – there is deliberately no `test` environment in `drizzle.config.ts`.
- It returns `{ db, reset, close }`. One instance at module scope (`await createTestDatabase()`), `reset()` between tests, `close()` in `afterAll`. `reset()` truncates every table in the schema, derived from the barrel, so a new table is covered automatically.
- Use the test database when behavior depends on query scoping or database constraints. A mocked lookup cannot fail on a wrong `where`. See `docs/testing.md`.
- `Database` (exported from `@repo/db`) is the driver-agnostic client type – node-postgres in production, PGlite in tests. Type parameters and helpers against it, not `NodePgDatabase`. Selected rows, relational queries and `.returning()` stay schema-typed; `execute()` and mutations without `.returning()` resolve to `unknown` (the command result belongs to the driver), and `$client` is not exposed. Add `.returning()` when a write needs to report anything.

## Environment

- Commands target development unless `DATABASE_ENV` is `staging` or `production`. Only the `:staging` and `:production` scripts set it; `ENVIRONMENT` is the API's runtime mode and has no effect here.
- `migrate` first runs `scripts/ensure-database.ts`, which creates a missing database only if it is local. The `:staging` and `:production` variants skip it.
- `migrate`, `studio` and `export` have `:staging` / `:production` variants; `seed` stops at `:staging`; `generate` and `push` have none.
- **`push` is enforced local, not merely documented as local.** `scripts/guard-push.ts` resolves the same `DATABASE_URL` the command would use and refuses a non-local host; `ALLOW_REMOTE_DB_PUSH=1` is the deliberate way past it. Reshaping in place is an unreviewed migration that can drop a column and its data.
- `scripts/create-app-role.sql` creates the least-privilege role Hyperdrive should use in staging and production. It is documentation-and-tooling only – nothing in the repo runs it.
- Development loads `.env.local` → `.env`, first value wins, and an exported value beats both, except that a non-local `DATABASE_URL` is refused unless it matches the files. The local API uses the same order without that check. Staging and production load only `.env.{DATABASE_ENV}.local`, override exported values, and throw if it is absent.
