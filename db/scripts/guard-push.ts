/**
 * @file Refuses `db:push` against a database that is not local.
 *
 * `push` diffs the schema and reshapes whatever it is pointed at, inferring the
 * change rather than applying a reviewed migration. That is fine against a
 * throwaway local database but not against one holding real rows, and
 * `.env.local` can point at either.
 *
 * Imports the Drizzle config for its side effects: a second copy of the logic
 * that resolves `DATABASE_URL` would eventually disagree with the one that
 * decides where `push` actually goes.
 */

import { Client } from "pg";

import "../drizzle.config";
import { isLocalDatabase } from "./local-database";

/** The deliberate way out, for a remote database that is genuinely disposable. */
const OVERRIDE = "ALLOW_REMOTE_DB_PUSH";

if (
  isLocalDatabase(process.env.DATABASE_URL!) ||
  process.env[OVERRIDE] === "1"
) {
  process.exit(0);
}

// The host the driver would use, which the URL alone may not show.
const { host } = new Client({ connectionString: process.env.DATABASE_URL! });

console.error(
  [
    ``,
    `Refusing to push to ${host}.`,
    ``,
    `\`push\` infers a schema change and applies it in place. Against a database`,
    `holding real rows that is a migration nobody reviewed, and it can drop a`,
    `column – and its data – to make the shapes agree.`,
    ``,
    `Use a reviewed migration instead:`,
    ``,
    `  bun db:generate              # write the migration`,
    `  bun db:migrate:staging       # apply it`,
    ``,
    `If this database really is disposable, say so explicitly:`,
    ``,
    `  ${OVERRIDE}=1 bun db:push`,
    ``,
  ].join("\n"),
);

process.exit(1);
