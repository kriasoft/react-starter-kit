// Request counters behind the limits on emails (docs/adr/0010-auth-email-limit.md)
// and on clients (docs/adr/0029-client-rate-limits.md). Not Better Auth's model of
// that name: the adapter never sees it.

import {
  index,
  integer,
  snakeCase,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const rateLimit = snakeCase.table(
  "rate_limit",
  {
    // What is counted, such as "auth:jane@example.com". A natural key, an
    // exception to the prefixed-ID convention: the upsert conflicts on it, and
    // nothing references the row. Built in apps/api/lib/rate-limit.ts.
    key: text().primaryKey(),
    count: integer().notNull(),
    windowStart: timestamp({ withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp({ withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp({ withTimezone: true, mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  // Pruning deletes by window age.
  (table) => [index("rate_limit_window_start_idx").on(table.windowStart)],
);
