# ADR-0021 One migration in the kit, append-only in projects

## Context

Most projects built from this kit never merge its updates, so they gain nothing from its migration history. Those that do merge can end up with an outdated database and no error: Git takes a file that only the kit edited without a conflict, and Drizzle skips it, because it goes by name and never compares contents.

Within a project, several people or agents change the schema at the same time. Drizzle 1.0 is made for that: each migration has its own folder, a database runs every one it has not run, and `drizzle-kit check` fails when two branches change the same thing. Drizzle 0.x kept one ordered journal, so parallel migrations had to be generated again after each merge.

## Decision

- **The kit keeps one migration.** A schema change regenerates it under the same name, as described in `.github/CONTRIBUTING.md`.
- **Projects are append-only.** They keep their own migrations and generate the kit's schema changes on top. See [Merging Schema Changes](../database/migrations.md#merging-schema-changes).
- **Drizzle merges parallel migrations**, pinned to an exact 1.0 release candidate, because 0.x can't and candidates still change formats and APIs. There is no tool of our own.
- **`db:migrate` refuses a database that ran another version of a file, or the same file under another name.** Drizzle would skip the first and repeat the second. `packages/db/scripts/guard-migrate.ts` compares the files with what the database ran, because nothing in the repository alone can show the problem. It allows a migration that ran and has no folder, or an older commit could not be deployed. So it misses one that was both renamed and edited: only the hash links it to its record. The same time proves nothing, because parallel branches can share a second.
- **It only warns about a migration recorded twice.** Drizzle takes no lock, so two migrators at once can both change the data. Refusing would block every later release without undoing that.

## Alternatives

- **Append-only migrations in the kit** – every new project would start with all of them, and a project with its own has to generate the changes again anyway.
- **Waiting for the final 1.0, with a script that renumbers a branch's 0.x migrations** – more code to maintain than the upgrade, and every branch has to run it after every merge.
- **`drizzle-kit generate --fix-conflicts`** – deletes the conflicting migrations of both sides, including those that shared databases ran.
- **A CI check that rejects edited migrations** – the kit edits its own, and in a project it would block the repair, which restores the version a database ran.

## Consequences

- Regenerated SQL shows neither renames nor data changes, so commit messages must name them. Nothing detects one that is left out, and a rename taken for a new table loses its rows.
- After a kit schema change, the kit's own databases have to be recreated or repaired.
- The guard depends on how Drizzle records migrations, which `packages/db/migrations.test.ts` verifies. Remove it once Drizzle compares contents itself. Its rules for histories of Drizzle 0.x can go once no project has one.
- `drizzle-kit check` compares schema changes only. Whether SQL written by hand works in either order is up to its author.
- Projects still on 0.x convert their history once, see [Upgrade from Drizzle 0.x](../database/migrations.md#upgrade-from-drizzle-0x).
