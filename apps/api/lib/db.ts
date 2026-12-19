/** @file Drizzle client for PostgreSQL. */

import { schema } from "@repo/db";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

export function createDb(connectionString: string) {
  const pool = new Pool({
    connectionString,
    // Runs a request's queries one at a time, batched tRPC calls included. Also
    // makes using `db` inside `db.transaction()` fail after the timeout below;
    // with more connections it would silently run outside the transaction.
    max: 1,
    connectionTimeoutMillis: 10_000,
  });

  // The pool replaces a dropped idle connection by itself, but without this
  // listener the error would be uncaught.
  pool.on("error", (error) => {
    console.error("Idle database connection dropped:", error.message);
  });

  return drizzle(pool, { schema, casing: "snake_case" });
}
