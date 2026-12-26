import { createHash } from "node:crypto";

type MigrationFile = {
  tag: string;
  /** Time in the journal, which Drizzle stores as `created_at`. */
  when: number;
  sql: string;
};

type AppliedMigration = {
  when: number;
  /** SHA-256 of the SQL file at the time it ran. */
  hash: string;
};

/**
 * Finds the migrations that Drizzle would skip while reporting success.
 *
 * Drizzle compares each `when` with the newest one in the database and nothing
 * else, so it skips a file edited after it ran and a file older than the newest.
 * See docs/adr/0021-kit-and-project-migrations.md.
 */
export function findSkippedMigrations(
  files: MigrationFile[],
  applied: AppliedMigration[],
): string[] {
  const newest = Math.max(...applied.map(({ when }) => when));

  return files.flatMap(({ tag, when, sql }) => {
    const row = applied.find((migration) => migration.when === when);
    if (row) {
      return hashes(sql).includes(row.hash)
        ? []
        : [`${tag} – the database ran another version, ${row.hash}`];
    }
    return when > newest
      ? []
      : [`${tag} – older than the newest migration the database ran`];
  });
}

/** With LF and CRLF: the database may have run a file from a Windows checkout. */
function hashes(sql: string) {
  const lf = sql.replaceAll("\r\n", "\n");
  return [lf, lf.replaceAll("\n", "\r\n")].map((text) =>
    createHash("sha256").update(text).digest("hex"),
  );
}
