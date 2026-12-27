import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeEach, expect, test } from "vitest";

import {
  findHistoryProblems,
  type AppliedMigration,
} from "./scripts/migration-history";

const folder = fileURLToPath(new URL("./migrations", import.meta.url));

// Drizzle runs a folder without a snapshot, and diffs one without SQL, so half
// of a migration can be committed. It reads the time from the name, and
// `db:check` accepts a name without one.
test("every migration has a time, its SQL and its snapshot", () => {
  for (const name of readdirSync(folder)) {
    expect(name).toMatch(/^\d{14}_/);
    expect(readdirSync(join(folder, name)).toSorted(), name).toEqual([
      "migration.sql",
      "snapshot.json",
    ]);
  }
});

// Also fails if parallel migrations conflict. `db:check` only warns about a
// schema change without a migration.
test("every schema change has a migration", { timeout: 60_000 }, () => {
  const { error, status, stdout, stderr } = spawnSync(
    "bun",
    ["--bun", "drizzle-kit", "check", "--output", "json"],
    { cwd: import.meta.dirname, encoding: "utf8" },
  );
  if (error) throw error;
  expect(status, stderr || stdout).toBe(0);
  expect(JSON.parse(stdout)).toEqual({
    status: "ok",
    dialect: "postgresql",
  });
});

// How Drizzle treats a database's history, which the guard relies on and an
// upgrade could change.
const client = new PGlite();
const db = drizzle({ client });
const temp = mkdtempSync(join(tmpdir(), "migrations-"));

afterAll(async () => {
  await client.close();
  rmSync(temp, { recursive: true });
});

beforeEach(async () => {
  await client.exec(
    "drop schema if exists drizzle cascade; drop schema public cascade; create schema public",
  );
  rmSync(temp, { recursive: true });
  mkdirSync(temp);
});

function write(name: string, statements: string) {
  mkdirSync(join(temp, name), { recursive: true });
  writeFileSync(join(temp, name, "migration.sql"), statements);
}

async function findProblems(migrationsFolder: string) {
  const { rows } = await db.execute<AppliedMigration>(
    sql`select * from drizzle.__drizzle_migrations order by id`,
  );
  return findHistoryProblems(readMigrationFiles({ migrationsFolder }), rows);
}

const appliedNames = async () =>
  (
    await db.execute<{ name: string }>(
      sql`select name from drizzle.__drizzle_migrations order by id`,
    )
  ).rows.map(({ name }) => name);

test("the guard accepts a database that Drizzle migrated", async () => {
  await migrate(db, { migrationsFolder: folder });
  expect(await appliedNames()).toHaveLength(readdirSync(folder).length);
  expect(await findProblems(folder)).toEqual([]);
});

const INIT = "20260101000000_init";
const EARLY = "20260102000000_early";
const LATE = "20260103000000_late";
const BREAKPOINT = "--> statement-breakpoint";
const initSql = `create table item (id int primary key, a text);${BREAKPOINT}
insert into item values (1, 'x');`;
const branches = {
  // A backfill that changes the data again on a second run
  [EARLY]: "update item set a = a || '!'",
  [LATE]: "alter table item add b int not null default 7",
};

test.each([
  [EARLY, LATE],
  [LATE, EARLY],
] as const)("runs %s before %s, each once", async (first, second) => {
  write(INIT, initSql);
  await migrate(db, { migrationsFolder: temp });
  for (const name of [first, second]) {
    write(name, branches[name]);
    expect(await findProblems(temp)).toEqual([]);
    await migrate(db, { migrationsFolder: temp });
  }
  await migrate(db, { migrationsFolder: temp });

  expect(await appliedNames()).toEqual([INIT, first, second]);
  const { rows } = await db.execute(sql`select * from item`);
  expect(rows).toEqual([{ id: 1, a: "x!", b: 7 }]);
});

test("upgrades the history of Drizzle 0.x without running it again", async () => {
  write(INIT, initSql);
  write(EARLY, branches[EARLY]);
  const files = readMigrationFiles({ migrationsFolder: temp });
  await client.exec(
    `create schema drizzle;
     create table drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)`,
  );
  for (const { sql: statements, hash, folderMillis } of files) {
    await client.exec(statements.join(""));
    // 0.x recorded milliseconds; the name of a folder has only seconds.
    await db.execute(
      sql`insert into drizzle.__drizzle_migrations (hash, created_at) values (${hash}, ${folderMillis + 613})`,
    );
  }
  write(LATE, branches[LATE]);

  expect(await findProblems(temp)).toEqual([]);
  await migrate(db, { migrationsFolder: temp });

  expect(await appliedNames()).toEqual([INIT, EARLY, LATE]);
  const { rows } = await db.execute(sql`select * from item`);
  expect(rows).toEqual([{ id: 1, a: "x!", b: 7 }]);
});

// Why the guard exists. Remove the check once Drizzle refuses these itself.
test("Drizzle skips an edited migration and repeats a renamed one", async () => {
  write(INIT, initSql);
  write(EARLY, branches[EARLY]);
  await migrate(db, { migrationsFolder: temp });

  write(INIT, `${initSql}${BREAKPOINT}\ncreate table missing ();`);
  cpSync(join(temp, EARLY), join(temp, LATE), { recursive: true });
  rmSync(join(temp, EARLY), { recursive: true });
  expect(await findProblems(temp)).toHaveLength(2);
  await migrate(db, { migrationsFolder: temp });

  const { rows } = await db.execute(
    sql`select a, to_regclass('missing') as missing from item`,
  );
  expect(rows).toEqual([{ a: "x!!", missing: null }]);
});
