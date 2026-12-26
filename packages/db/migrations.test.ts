import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { sql } from "drizzle-orm";
import { expect, test } from "vitest";

import * as schema from "./schema";
import { findSkippedMigrations } from "./scripts/skipped-migrations";
import { createTestDatabase } from "./testing";

const folder = fileURLToPath(new URL("./migrations", import.meta.url));
const read = (path: string) => readFileSync(`${folder}/${path}`, "utf8");

const journal: { entries: { tag: string; when: number }[] } = JSON.parse(
  read("meta/_journal.json"),
);
const tags = journal.entries.map(({ tag }) => tag);

// Drizzle runs what the journal lists and ignores any other file.
test("the journal lists every migration", () => {
  const files = readdirSync(folder).filter((name) => name.endsWith(".sql"));
  expect(files.sort()).toEqual(tags.map((tag) => `${tag}.sql`).sort());
});

// `db:generate` exits with 0 even when it fails, and `db:check` does not read
// the schema. Fails with "Interactive prompts require a TTY" when the missing
// change could be a rename.
test("every schema change has a migration", async () => {
  const latestSnapshot = JSON.parse(
    read(`meta/${tags.at(-1)!.split("_")[0]}_snapshot.json`),
  );
  const currentSnapshot = generateDrizzleJson(
    schema,
    latestSnapshot.id,
    undefined,
    "snake_case",
  );
  expect(await generateMigration(latestSnapshot, currentSnapshot)).toEqual([]);
});

// The guard relies on what Drizzle records, which an upgrade could change.
test("the guard accepts a database that Drizzle migrated", async () => {
  const { db, close } = await createTestDatabase();
  const applied = await db
    .select({
      when: sql<number>`created_at`.mapWith(Number),
      hash: sql<string>`hash`,
    })
    .from(sql`drizzle.__drizzle_migrations`);
  await close();

  const files = journal.entries.map(({ tag, when }) => ({
    tag,
    when,
    sql: read(`${tag}.sql`),
  }));
  expect(applied).toHaveLength(files.length);
  expect(findSkippedMigrations(files, applied)).toEqual([]);
});
