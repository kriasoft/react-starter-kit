import { createHash } from "node:crypto";

import { expect, test } from "vitest";

import {
  findHistoryProblems,
  findRepeatedMigrations,
} from "./migration-history";

const file = (name: string, folderMillis: number, sql: string) => ({
  name,
  folderMillis,
  sql: [sql],
});
const init = file("1_init", 1000, "select 1;\nselect 2;\n");
const next = file("2_next", 2000, "select 3;\n");

const hash = (sql: string) => createHash("sha256").update(sql).digest("hex");
const ran = ({ name, folderMillis, sql }: typeof init) => ({
  name,
  created_at: String(folderMillis),
  hash: hash(sql.join("")),
});
// Its table has no names, and the time in milliseconds
const ran0x = (migration: typeof init) => ({
  created_at: String(migration.folderMillis + 613),
  hash: ran(migration).hash,
});

test.each([
  ["a new database", [], []],
  ["one with pending migrations", [init, next], [ran(init)]],
  ["one with a late migration", [init, next], [ran(next)]],
  ["a deploy of an older commit", [init], [ran(init), ran(next)]],
  ["one that Drizzle 0.x migrated", [init, next], [ran0x(init), ran0x(next)]],
  ["pending migrations on top of 0.x", [init, next], [ran0x(init)]],
  // The time alone does not make it the same migration.
  [
    "one of another branch from the same second",
    [init, file("2_other", 2000, "select 4;\n")],
    [ran(init), ran(next)],
  ],
  // Two migrators at once can record a migration twice.
  ["one recorded twice", [init], [ran(init), ran(init)]],
  ["one that Drizzle 0.x recorded twice", [init], [ran0x(init), ran0x(init)]],
  [
    "one of two in one second that Drizzle 0.x recorded twice",
    [init, file("1_other", 1000, "select 4;")],
    [ran0x(init), ran0x(init), ran0x(file("1_other", 1000, "select 4;"))],
  ],
  [
    "a file with mixed line endings",
    [file("1_init", 1000, "select 1;\r\nselect 2;\n")],
    [ran(file("1_init", 1000, "select 1;\r\nselect 2;\n"))],
  ],
  [
    "two migrations of 0.x in one second",
    [init, file("1_other", 1000, "select 4;")],
    [ran0x(file("1_other", 1000, "select 4;")), ran0x(init)],
  ],
])("allows %s", (_, files, applied) => {
  expect(findHistoryProblems(files, applied)).toEqual([]);
});

test("allows a file that differs only in line endings", () => {
  const crlf = file("1_init", 1000, init.sql[0].replaceAll("\n", "\r\n"));
  expect(findHistoryProblems([init], [ran(crlf)])).toEqual([]);
  expect(findHistoryProblems([crlf], [ran(init)])).toEqual([]);
});

const edited = file("1_init", 1000, "select 0;");

test.each([
  [
    "a migration edited after it ran",
    [edited, next],
    [ran(init)],
    `1_init – the database ran another version, ${ran(init).hash}`,
  ],
  [
    "one recorded twice, with another version",
    [init],
    [ran(init), { ...ran(init), hash: "other" }],
    "1_init – the database ran another version, other",
  ],
  [
    "one edited after Drizzle 0.x ran it",
    [edited, next],
    [ran0x(init)],
    `1_init – the database ran another version, ${ran(init).hash}`,
  ],
  [
    "one renamed after it ran",
    [file("3_init", 3000, init.sql[0])],
    [ran(init)],
    "3_init – the database ran it as 1_init, and would run it again",
  ],
  [
    "one that Drizzle 0.x ran and that has no folder",
    [next],
    [ran0x(init), ran0x(next)],
    `1970-01-01T00:00:01.613Z – the database ran a migration of this time that has no folder, ${ran(init).hash}`,
  ],
  // Drizzle matches both rows to the one folder, and runs the other again.
  [
    "one that Drizzle 0.x recorded under another time",
    [init, file("2_same", 2000, init.sql[0])],
    [ran0x(init), { ...ran0x(init), created_at: "5000" }],
    `1970-01-01T00:00:05.000Z – the database ran a migration of this time that has no folder, ${ran(init).hash}`,
  ],
  [
    "one that Drizzle 0.x skipped",
    [init, next],
    [ran0x(next)],
    "1_init – has no record of its own, although Drizzle 0.x ran one as new, and 1.0 would run it now",
  ],
  [
    "one that Drizzle 0.x skipped in the second of its last migration",
    [init, file("1_other", 1000, "select 4;")],
    [ran0x(init)],
    "1_other – has no record of its own, although Drizzle 0.x ran one as new, and 1.0 would run it now",
  ],
  // Drizzle gives both rows the name of the first, and runs the second again.
  [
    "two identical ones that Drizzle 0.x ran in one second",
    [init, file("1_same", 1000, init.sql[0])],
    [ran0x(init), ran0x(init)],
    "1_same – has no record of its own, although Drizzle 0.x ran one as new, and 1.0 would run it now",
  ],
  [
    "one that Drizzle 0.x ran after the upgrade",
    [init, next],
    [ran(init), { ...ran0x(next), name: null }],
    "2_next – Drizzle 0.x ran it after the upgrade to 1.0, which has no name for it and would run it again",
  ],
  [
    "one that Drizzle 0.x ran in a new table of 1.0",
    [init],
    [{ ...ran0x(init), name: null }],
    "1_init – Drizzle 0.x ran it after the upgrade to 1.0, which has no name for it and would run it again",
  ],
  [
    "one that Drizzle 0.x ran after the upgrade, in the second of another",
    [init],
    [ran(init), { ...ran0x(edited), name: null }],
    `${ran(edited).hash} – Drizzle 0.x ran it after the upgrade to 1.0, which has no name for it and would run it again`,
  ],
])("reports %s", (_, files, applied, problem) => {
  expect(findHistoryProblems(files, applied)).toContain(problem);
});

test("names each migration that ran more than once", () => {
  expect(
    findRepeatedMigrations([ran(init), ran(next), ran(next), ran(next)]),
  ).toEqual(["2_next"]);
  expect(
    findRepeatedMigrations([ran0x(init), ran0x(next), ran0x(init)]),
  ).toEqual([`1613, ${ran(init).hash}`]);
  // Two that only share their time or their SQL
  const other = file("1_other", 1000, "select 4;");
  const same = file("2_same", 2000, init.sql[0]);
  expect(findRepeatedMigrations([init, other, same].map(ran))).toEqual([]);
  expect(findRepeatedMigrations([init, other, same].map(ran0x))).toEqual([]);
});
