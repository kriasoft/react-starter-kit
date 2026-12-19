/** @file Drizzle client for PostgreSQL. */

import { schema } from "@repo/db";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

export function createDb(connectionString: string) {
  const pool = new Pool({
    connectionString,
    // A request's queries run one at a time, batched tRPC calls included. With
    // more connections, using `db` inside `db.transaction()` would silently run
    // outside the transaction; with one, it fails after the timeout below.
    max: 1,
    connectionTimeoutMillis: 10_000,
  });

  // The pool replaces a dropped idle connection by itself, but without a
  // listener the event is thrown as an uncaught error.
  pool.on("error", (error) => {
    console.error("Idle database connection dropped:", error.message);
  });

  return drizzle(pool, { schema, casing: "snake_case" });
}
