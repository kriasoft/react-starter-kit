/**
 * @file Refuses `db:migrate` when the files don't match what the database ran, in
 * the cases that Drizzle accepts without an error, and warns about repeated
 * records. Reads the database and changes nothing.
 */

import { fileURLToPath } from "node:url";

import { readMigrationFiles } from "drizzle-orm/migrator";
import { Client, escapeIdentifier } from "pg";

import config from "../drizzle.config";
import {
  findHistoryProblems,
  findRepeatedMigrations,
  type AppliedMigration,
} from "./migration-history";

const files = readMigrationFiles({
  migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)),
});
const applied = await readAppliedMigrations();
const problems = findHistoryProblems(files, applied);
const repeated = findRepeatedMigrations(applied);

if (repeated.length > 0) {
  console.warn(
    [
      ``,
      `Warning: the database has more than one record for these. A data change may`,
      `have run twice, from these or from another migration with the same SQL. See`,
      `"If It Warns About a Repeated Migration" in docs/database/migrations.md.`,
      ``,
      ...repeated.map((line) => `  ${line}`),
      ``,
    ].join("\n"),
  );
}

if (problems.length > 0) {
  console.error(
    [
      ``,
      `Refusing to migrate. These don't match what the database ran, and Drizzle`,
      `would not notice:`,
      ``,
      ...problems.map((line) => `  ${line}`),
      ``,
      `If another local project shares this database, give this one its own database`,
      `name in DATABASE_URL.`,
      `If the database is disposable, drop it and migrate again. Otherwise see`,
      `"When db:migrate Refuses" in docs/database/migrations.md.`,
      ``,
    ].join("\n"),
  );
  process.exit(1);
}

async function readAppliedMigrations() {
  const client = new Client(process.env.DATABASE_URL!);
  try {
    await client.connect();
    // Drizzle's defaults. With a wrong name, every database would look new and pass.
    const { schema = "drizzle", table = "__drizzle_migrations" } =
      config.migrations ?? {};
    const migrationsTable = [schema, table].map(escapeIdentifier).join(".");
    const { rows: found } = await client.query(
      "select to_regclass($1) is not null as exists",
      [migrationsTable],
    );
    if (!found[0].exists) return [];

    // `*`, because a table of Drizzle 0.x has no `name`.
    const { rows } = await client.query<AppliedMigration>(
      `select * from ${migrationsTable} order by id`,
    );
    return rows;
  } finally {
    await client.end();
  }
}
