// Per-address request counters for auth emails (OTP codes, reset and
// verification links); see docs/adr/0010-auth-email-limit.md. Not a Better
// Auth model: the adapter never sees it.

import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const authEmailLimit = pgTable(
  "auth_email_limit",
  {
    // Natural key, an exception to the prefixed-ID convention: the upsert
    // conflicts on the address, and nothing references the row.
    email: text().primaryKey(),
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
  (table) => [index("auth_email_limit_window_start_idx").on(table.windowStart)],
);
