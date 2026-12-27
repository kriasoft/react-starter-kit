import { createHash } from "node:crypto";

import type { MigrationMeta } from "drizzle-orm/migrator";

type MigrationFile = Pick<MigrationMeta, "name" | "folderMillis" | "sql">;

/** A row of Drizzle's table. */
export type AppliedMigration = {
  /** Folder name. A 0.x table has no such column; null if 0.x wrote to a 1.0 one. */
  name?: string | null;
  /** Milliseconds, although 1.0 records whole seconds. */
  created_at: string | number;
  /** SHA-256 of the SQL file at the time it ran. */
  hash: string;
};

/**
 * Finds the migrations that Drizzle would skip or run again without an error, and
 * the old ones that 0.x has no record of and 1.0 would run now.
 *
 * Drizzle runs every folder whose name the database has not recorded, and
 * compares nothing else. It fills in the names of a 0.x history by time, to the
 * second, and falls back to the contents. This refuses what that fallback would
 * accept, because it can give two rows one name.
 * See docs/adr/0021-kit-and-project-migrations.md.
 *
 * A migration that ran and has no folder is allowed, or an older commit could not
 * be deployed. So one that was both renamed and edited is not found: only its hash
 * links it to its record, and parallel branches can share a second.
 */
export function findHistoryProblems(
  files: MigrationFile[],
  applied: AppliedMigration[],
): string[] {
  const problems: string[] = [];
  const recorded = new Set<string>();
  const withoutFolder: AppliedMigration[] = [];

  for (const row of applied) {
    const file =
      typeof row.name === "string"
        ? files.find(({ name }) => name === row.name)
        : findByTime(files, row);

    if (row.name === null) {
      const known = file && acceptedHashes(file).includes(row.hash);
      problems.push(
        `${known ? file.name : row.hash} – Drizzle 0.x ran it after the upgrade to 1.0, which has no name for it and would run it again`,
      );
    } else if (file) {
      if (!acceptedHashes(file).includes(row.hash)) {
        problems.push(
          `${file.name} – the database ran another version, ${row.hash}`,
        );
      }
    } else if (row.name === undefined) {
      const time = new Date(Number(row.created_at)).toISOString();
      problems.push(
        `${time} – the database ran a migration of this time that has no folder, ${row.hash}`,
      );
    } else {
      withoutFolder.push(row);
    }
    if (file) recorded.add(file.name);
  }

  const newest0x = Math.max(
    ...applied.filter(({ name }) => name === undefined).map(floorToSecond),
  );
  for (const file of files) {
    if (recorded.has(file.name)) continue;
    const accepted = acceptedHashes(file);
    const renamed = withoutFolder.find((row) => accepted.includes(row.hash));
    if (renamed) {
      problems.push(
        `${file.name} – the database ran it as ${renamed.name}, and would run it again`,
      );
    } else if (file.folderMillis <= newest0x) {
      problems.push(
        `${file.name} – has no record of its own, although Drizzle 0.x ran one as new, and 1.0 would run it now`,
      );
    }
  }
  return problems;
}

/**
 * Names the migrations that the database recorded more than once. Drizzle takes no
 * lock, so two migrators at once can both run one that only changes data. A name
 * that Drizzle filled in for a 0.x row can belong to another migration with the
 * same SQL.
 */
export function findRepeatedMigrations(applied: AppliedMigration[]): string[] {
  const keys = applied.map(
    ({ name, created_at, hash }) => name ?? `${created_at}, ${hash}`,
  );
  return [...new Set(keys.filter((key, index) => keys.indexOf(key) < index))];
}

/** The folder whose name Drizzle would fill in for a row of 0.x. */
function findByTime(files: MigrationFile[], row: AppliedMigration) {
  const candidates = files.filter(
    ({ folderMillis }) => folderMillis === floorToSecond(row),
  );
  return candidates.length > 1
    ? candidates.find((file) => sha256(fileText(file)) === row.hash)
    : candidates[0];
}

const floorToSecond = ({ created_at }: AppliedMigration) =>
  Math.floor(Number(created_at) / 1000) * 1000;

/** Drizzle splits the file at this marker and hashes it whole. */
const fileText = ({ sql }: MigrationFile) =>
  sql.join("--> statement-breakpoint");

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

/** Also with LF and CRLF: the database may have run a file from a Windows checkout. */
function acceptedHashes(file: MigrationFile) {
  const text = fileText(file);
  const lf = text.replaceAll("\r\n", "\n");
  return [text, lf, lf.replaceAll("\n", "\r\n")].map(sha256);
}
