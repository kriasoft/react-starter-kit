/** @file Drizzle client for PostgreSQL over Cloudflare Hyperdrive. */

import { schema } from "@repo/db";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

export function createDb(hyperdrive: Hyperdrive) {
  const client = postgres(hyperdrive.connectionString, {
    // Runs a request's queries one at a time, batched tRPC calls included.
    // Workers caps how many connections a request can open at once, so check
    // that limit before raising this.
    max: 1,
    connect_timeout: 10,
    idle_timeout: 20,
    max_lifetime: 60 * 30,
    transform: {
      undefined: null,
    },
    onnotice: () => {},
  });

  return drizzle(client, { schema, casing: "snake_case" });
}
