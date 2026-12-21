/** @file Drizzle client for PostgreSQL. */

import { schema } from "@repo/db";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

/**
 * `max` defaults to 1, which runs a request's queries one at a time, batched
 * tRPC calls included, and makes using `db` inside `db.transaction()` fail
 * after the timeout below. With a spare connection that mistake no longer
 * fails: the query silently runs outside the transaction.
 */
export function createDb(connectionString: string, { max = 1 } = {}) {
  const pool = new Pool({
    connectionString,
    max,
    connectionTimeoutMillis: 10_000,
  });

  // The pool replaces a dropped idle connection by itself, but without this
  // listener the error would be uncaught.
  pool.on("error", (error) => {
    console.error("Idle database connection dropped:", error.message);
  });

  return drizzle(pool, { schema, casing: "snake_case" });
}
