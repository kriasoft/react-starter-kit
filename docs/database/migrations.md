# Migrations

Drizzle Kit generates SQL migrations by comparing your TypeScript schema with the migrations so far. Each one is a folder in `packages/db/migrations/`, named after its time in UTC, with the SQL and a snapshot of what it changes. Each database records the names of the ones it has applied.

## Workflow

**1. Edit the schema** in `packages/db/schema/`.

**2. Generate a migration:**

```bash
bun db:generate
```

This writes a folder such as `20260114093012_add_product_table/`, with `migration.sql` and `snapshot.json`. Commit both.

If a new table or column could be a renamed one, it asks. Choose the rename when it holds the same data: the other answer drops the old one with its rows. Without a terminal it writes nothing, exits with 2 and prints the `--hints` that answer the question.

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

> [!WARNING]
> Running `bun db:migrate` on a database created with `push` fails, because it starts from the first migration and the tables already exist. Drop the local database first; `db:migrate` creates it again.

## Targeting Environments

To migrate another database, run `bun db:migrate:staging` or `bun db:migrate:production`. Each reads only its own `.env.<environment>.local` file and fails if that file is missing. See [Environment Targeting](./index.md#environment-targeting).

## Merging Schema Changes

Branches can add migrations at the same time. A database runs every migration it has not run yet, older ones included, so the order in which branches land doesn't matter.

For an update of React Starter Kit (`seed/main`), follow only the steps in [From React Starter Kit](#from-react-starter-kit).

### From main

> [!WARNING]
> The steps below can rename or replace migrations of your branch. Never do that to one that a shared database ran: stop, and decide with your team how to bring that database and `main` together.

**1. Merge or rebase as usual.** Each migration has its own folder, so conflicts are normally only in `packages/db/schema/`. If both branches created a folder with the same name, Git reports a conflict inside it. Keep both: restore the one from `main`, and save yours under another name, such as `<time>_<name>-2`. Get your files with `git show HEAD:<path>` in a merge, and `git show REBASE_HEAD:<path>` in a rebase. Leave `snapshot.json` as it is. If your local database already ran yours, start a new one.

**2. Check the result.** `db:check` knows nothing about SQL that you wrote yourself. If yours reads or writes a table that `main` changed too, make sure that it works both before and after that change: a new database runs migrations by time, and an existing one in the order they landed.

```bash
bun db:check && bun run test --run && bun db:migrate
```

If these pass, there is nothing to generate. `db:check` fails if both sides change the same thing. It only warns about a schema change without a migration, but the tests fail on one: if resolving a conflict made such a change, run `bun db:generate --name <change>` and check again.

**3. If `db:check` reports a conflict**, finish the merge or rebase first. Then redo your migration that the report names and those you added after it. Earlier ones stay, and so do all of `main`. This lists yours:

```bash
git fetch origin
git diff --name-only --no-renames --diff-filter=A origin/main -- packages/db/migrations
```

> [!WARNING]
> Don't run the `drizzle-kit generate --fix-conflicts` that the report suggests. It deletes migrations of both sides, including those that production already ran.

1. Move the ones to redo out of `migrations/`, and run `bun db:check` again until it reports no conflict.
2. Run `bun db:generate --name <change>`. If `main` already made the same change, there is nothing to generate: add `--custom`.
3. Replace the SQL in the new file with the SQL of the folders you moved, in their order, with `--> statement-breakpoint` between the files. Change only what conflicts with `main`. The generated SQL shows the final result but not the steps: if you added a column with `DEFAULT 7` and dropped the default later, it leaves existing rows without the 7.
4. If your local database ran the folders you moved, it can't go on. Drop it if you don't need its data, otherwise start another one. Migrate, best with the migrations and some rows of `main` already in it, and look at the rows that your SQL changes. Then compare its tables with the schema, because `db:check` doesn't read your SQL:

   ```bash
   bun db:push --explain   # only prints the differences; without the flag, it applies them
   ```

### From React Starter Kit

React Starter Kit rewrites its only migration for each schema change, so keep your own history and generate its changes on top. Follow these steps whenever a merge changes files in `migrations/`, even if Git reports no conflict.

> [!IMPORTANT]
> If `git ls-tree -r --name-only main | grep meta/_journal.json` prints a file, your project is still on Drizzle 0.x. Do step 1 of [Upgrade from Drizzle 0.x](#upgrade-from-drizzle-0x) before you go on, even if the merge is already open.

**1. Merge without committing**, with the "Merge" commands in `.agents/skills/merge-seed/SKILL.md`. They set `MB`, the commit that both sides started from, and also cover a project that shares no Git history with the kit. Resolve the conflicts in `packages/db/schema/`.

**2. Read what the kit changed**, and note the renames and the statements that move or change data. The SQL shows neither, but the commit messages name them:

```bash
git diff "$MB" seed/main -- '*/migrations/*.sql'
git log "$MB..seed/main" -- '*/migrations/*'
```

**3. Restore your history, then generate the rest.** The first command also undoes edits that Git merged without a conflict and removes the kit's files. If it brings back `meta/_journal.json`, follow [Upgrade from Drizzle 0.x](#upgrade-from-drizzle-0x) from step 1 to 4 before the second:

```bash
git restore --source=HEAD --staged --worktree packages/db/migrations
bun db:generate --name <change>
```

**4. Add the data changes from step 2.** `db:generate` compares schemas, so it cannot know about them. Put them in the generated file where the order matters, such as a backfill before `SET NOT NULL`, or in a migration of their own with `bun db:generate --custom --name <change>`.

**5. Check the result** as in step 2 of [From main](#from-main), then stage everything, deleted files included, with `git add -A packages/db/migrations`, and commit the merge. Before you release it, also migrate a copy of your production database, such as a Neon branch.

Only `bun db:push --explain` compares a database's tables with the schema, and it refuses one that isn't local. The other commands miss changes made to a database by hand.

## When `db:migrate` Refuses

Drizzle goes by the names of the folders. It never notices that a migration was edited after it ran, and it runs a renamed one again. `bun db:migrate` therefore first compares the files with what the database ran, and names each migration that differs.

It recognizes a renamed migration by its SQL. If you rename one and also change its SQL, even by a space, it looks like a new one and runs again. So never rename, edit or remove a migration that a shared database ran.

If the database is disposable, drop it and migrate again. Otherwise fix the files, not the database's records:

- **The database ran another version** – restore the folder from before the edit, and put what the edit added in a new migration. The message shows the SHA-256 of the version that ran, to compare with `shasum -a 256`:

  ```bash
  git log --oneline -- packages/db/migrations/<folder>
  git show "<commit>:packages/db/migrations/<folder>/migration.sql" | shasum -a 256
  git diff <commit> -- packages/db/migrations/<folder>/migration.sql   # copy what the edit added
  git restore --source=<commit> packages/db/migrations/<folder>
  bun db:generate --name <change>
  ```

  `db:generate` finds only schema changes. Add the rest of the edit, such as a backfill, to the new file, or use `--custom` if it finds nothing. Databases that ran different versions can't share one history: keep the one that production ran. Recreate the others if their data is disposable, otherwise stop and plan how to move it.

- **The database ran it under another name** – give the folder its old name back.
- **Drizzle 0.x** – the database ran its last migrations with a version that recorded no names. See [If It Refuses a History of Drizzle 0.x](#if-it-refuses-a-history-of-drizzle-0x).

A database may have run migrations that you have no folder for, such as those of another branch or a later release. That is allowed, so that you can deploy an older commit.

### If It Warns About a Repeated Migration

Drizzle takes no lock, so two `db:migrate` at the same time can both run a migration that only changes data. The command warns about it but goes on. Check whether the data changed twice and repair it. Then delete the extra row in `drizzle.__drizzle_migrations`, which has no other use. To prevent it, never migrate a database by hand while CI releases to it.

## Upgrade from Drizzle 0.x

A project whose `migrations/` folder still has `meta/_journal.json` needs this once. It changes no table and runs no migration again. Do it on its own, before anything else changes the schema.

**1. Before you change anything, migrate every shared database** with the old version, so that nothing is pending. If its `db:migrate` refuses one, resolve that first. Then you can still go back to the old version, and no migration that 0.x skipped comes up later.

If a merge is already open, leave it and use a separate checkout of `main`, which still has the old version. It needs its own `.env.<environment>.local`:

```bash
git worktree add --detach ../before-upgrade main
cd ../before-upgrade && bun install
```

Then go back to the checkout with the merge for the next steps.

**2. Upgrade the code.** Update the manifests and the lockfile, and run `bun install`: the old `drizzle-kit` can't do step 3. Drizzle Kit no longer converts names for the whole project, so define every table with `snakeCase.table()` instead of `pgTable()`. Move the relations to `packages/db/relations.ts`, and write each `where` in `db.query` as an object. Then run `bun typecheck` and fix every error: at run time, Drizzle ignores the old `where` functions and returns all rows.

**3. Convert the history.** This copies the SQL unchanged and names each folder after its time in the journal:

```bash
bun --cwd packages/db --bun drizzle-kit up
bun db:check
```

If it asks you to change a time in the journal, stop: databases recorded that time. Such migrations need a decision for each database.

**4. Make `db:check` find no difference**, except the kit's own schema changes if you do this as part of a kit merge. `bun db:generate --explain` lists them. Don't generate a migration to silence it: match the schema to what the databases have.

- 0.x named a unique constraint after the TypeScript key, such as `project_fullName_unique`. Pass that name to `unique()`.
- 0.x wrote the table name in an index condition. Write the condition as in the migration: ``sql`"invitation"."status" = 'pending'` ``.

**5. Migrate a copy of the production database**, then release. `db:migrate` adds the names to the database's records and runs only what is pending.

From then on, never run `db:migrate` of the old version on that database: it can refuse, or run a migration again. To go back to a release from before the upgrade, [roll back only the workers](../deployment/monitoring.md#rollback).

### If It Refuses a History of Drizzle 0.x

- **It ran a migration that has no folder** – the history lacks that migration, or its time changed, or its line endings if another one has the same second. Restore the original `migrations/` folder and convert it again.
- **A migration has no record of its own** – 0.x skipped it, unless another one of the same second has the same SQL (see below). Compare the database with its SQL. If the changes are missing, run them and record them in one transaction, otherwise only record them. The time is the one in the folder's name:

  ```sql
  begin;
  -- the SQL of the migration, if its changes are missing
  insert into drizzle.__drizzle_migrations (hash, created_at) values ('<SHA-256 of migration.sql>', <milliseconds>);
  commit;
  ```

- **Two migrations of the same second have the same SQL** – Drizzle gives both records the name of the first. If the table has a record for each, both ran: run nothing and insert nothing. Do Drizzle's upgrade by hand instead, on a copy first: add the columns `name text` and `applied_at timestamptz default now()` to the table, and set the `name` of every record to its folder.
- **0.x ran one after the upgrade** – if the message shows a hash and no name, restore the folder of that migration first. If another record has the folder's name, the migration ran twice: check its data changes, then delete the record without a name. Otherwise set its `name` to the folder's name.

## Tips

- **Name your migrations** – `bun db:generate --name add-product-table` produces clearer names than the random default.
- **One concern per migration** – avoid bundling unrelated schema changes. Smaller migrations are easier to review and roll back.
- **Never edit applied migrations** – if a migration has already run in staging or production, create a new migration to correct issues. `bun db:migrate` refuses an edited one.
- **Review before applying** – `db:generate` writes SQL to disk. Read the file before running `db:migrate`.
