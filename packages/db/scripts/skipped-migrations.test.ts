import { createHash } from "node:crypto";

import { expect, test } from "vitest";

import { findSkippedMigrations } from "./skipped-migrations";

const init = { tag: "0000_init", when: 10, sql: "select 1;\nselect 2;\n" };
const next = { tag: "0001_next", when: 20, sql: "select 3;\n" };
const ran = ({ when, sql }: { when: number; sql: string }) => ({
  when,
  hash: createHash("sha256").update(sql).digest("hex"),
});

test("allows new, partly migrated and up-to-date databases", () => {
  expect(findSkippedMigrations([init, next], [])).toEqual([]);
  expect(findSkippedMigrations([init, next], [ran(init)])).toEqual([]);
  expect(findSkippedMigrations([init, next], [ran(init), ran(next)])).toEqual(
    [],
  );
});

test("allows a file that differs only in line endings", () => {
  const crlf = { ...init, sql: init.sql.replaceAll("\n", "\r\n") };
  expect(findSkippedMigrations([init], [ran(crlf)])).toEqual([]);
  expect(findSkippedMigrations([crlf], [ran(init)])).toEqual([]);
});

test("reports a migration edited after it ran", () => {
  const old = ran({ when: 10, sql: "select 0;\n" });
  expect(findSkippedMigrations([init, next], [old])).toEqual([
    `0000_init – the database ran another version, ${old.hash}`,
  ]);
});

test("reports a migration older than the newest applied one", () => {
  const newest = ran({ when: 30, sql: "select 4;\n" });
  expect(findSkippedMigrations([init, next], [ran(init), newest])).toEqual([
    "0001_next – older than the newest migration the database ran",
  ]);
});
