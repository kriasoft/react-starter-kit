---
url: /database/migrations.md
---
# Migrations

Drizzle Kit generates SQL migrations by diffing your TypeScript schema against the latest snapshot. Migration files live in `packages/db/migrations/` alongside a journal that lists them in order. Each database records which ones it has applied.

## Workflow

**1. Edit the schema** in `packages/db/schema/`.

**2. Generate a migration:**

```bash
bun db:generate
```

This produces a numbered SQL file (e.g., `0001_add_product_table.sql`) in `packages/db/migrations/`.

**3. Review the generated SQL.** Drizzle Kit's output is generally correct, but always check for destructive operations – column drops, type changes, or data loss.

**4. Apply the migration:**

```bash
bun db:migrate
```

**5. Verify in Drizzle Studio:**

```bash
bun db:studio
```

## Push vs Migrate

| Command | What it does | Use when |
| --- | --- | --- |
| `bun db:migrate` | Applies pending migrations to the development DB | Local and shared development |
| `bun db:migrate:<env>` | Applies pending migrations to named DB | Staging and production |
| `bun db:push` | Syncs schema directly, no migration files | Local development, rapid prototyping |

Use `push` only for a disposable prototyping database. It is faster because it skips migration file generation, but it records nothing in the migration history.

::: warning

Running `bun db:migrate` on a database created with `push` fails, because it starts from the first migration and the tables already exist. Drop the local database first; `db:migrate` creates it again.

:::

## Targeting Environments

To migrate another database, run `bun db:migrate:staging` or `bun db:migrate:production`. Each reads only its own `.env.<environment>.local` file and fails if that file is missing. See [Environment Targeting](/database/#environment-targeting).

## Migration History Checks

After merging branches that both generated migrations, run:

```bash
bun db:check
```

This checks the generated migration history for conflicting branches. It does not connect to or detect drift in a live database; use introspection and a deliberate reconciliation migration for out-of-band database changes.

## Tips

* **Name your migrations** – `bun db:generate --name add-product-table` produces clearer filenames than auto-numbered defaults.
* **One concern per migration** – avoid bundling unrelated schema changes. Smaller migrations are easier to review and roll back.
* **Never edit applied migrations** – if a migration has already run in staging or production, create a new migration to correct issues.
* **Review before applying** – `db:generate` writes SQL to disk. Read the file before running `db:migrate`.
