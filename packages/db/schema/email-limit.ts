// Request counters behind the per-address and per-sender email limits; see
// docs/adr/0010-auth-email-limit.md. Not a Better Auth model: the adapter never
// sees it.

import {
  index,
  integer,
  snakeCase,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const emailLimit = snakeCase.table(
  "email_limit",
  {
    // What is counted, such as "auth:jane@example.com". A natural key, an
    // exception to the prefixed-ID convention: the upsert conflicts on it, and
    // nothing references the row. Built in apps/api/lib/email-limit.ts.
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
  (table) => [index("email_limit_window_start_idx").on(table.windowStart)],
);
