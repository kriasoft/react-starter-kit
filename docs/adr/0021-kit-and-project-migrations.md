# ADR-0021 One migration in the kit, append-only in projects

## Context

Most projects built from this kit never merge its updates, so they gain nothing from its migration history. Those that do merge can end up with an outdated database and no error: Git takes a file that only the kit edited without a conflict, and Drizzle skips it. Drizzle runs only migrations with a later timestamp than the newest one the database ran, and never compares contents.

## Decision

- **The kit keeps one migration.** A schema change regenerates `0000_init.sql`, as described in `.github/CONTRIBUTING.md`.
- **Projects are append-only.** They keep their own migrations and generate the kit's schema changes on top. See [Merging Schema Changes](../database/migrations.md#merging-schema-changes).
- **`db:migrate` refuses a database on which Drizzle would skip a migration.** `packages/db/scripts/guard-migrate.ts` compares the files with what the database ran, because nothing in the repository alone can show the problem.

## Alternatives

- **Append-only migrations in the kit** – every new project would start with all of them, and a project with its own has to generate the changes again anyway.
- **A CI check that rejects edited migrations** – the kit edits its own, and in a project it would block the repair, which restores the version a database ran.

## Consequences

- Regenerated SQL shows neither renames nor data changes, so commit messages must name them. Nothing detects one that is left out, and a rename taken for a new table loses its rows.
- After a kit schema change, the kit's own databases have to be recreated or repaired.
- The guard depends on how Drizzle records migrations, which `packages/db/migrations.test.ts` verifies. Remove it once Drizzle refuses skipped migrations itself.
