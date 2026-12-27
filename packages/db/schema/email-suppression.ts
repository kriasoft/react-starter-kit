// Optional emails that an address has turned off, one row per category; see
// docs/adr/0024-email-suppression.md. Not a Better Auth model: the adapter never
// sees it. No row means only that nobody turned the category off, not that anyone
// agreed to marketing.

import { snakeCase, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

export const emailSuppression = snakeCase.table(
  "email_suppression",
  {
    // Lowercased. No reference to `user`: the recipient may have no account.
    email: text().notNull(),
    // Checked by TypeScript only, so a new category needs no migration. Never one
    // for emails that people need, such as sign-in codes.
    category: text({ enum: ["invitation"] }).notNull(),
    createdAt: timestamp({ withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp({ withTimezone: true, mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [primaryKey({ columns: [table.email, table.category] })],
);

export type EmailCategory = typeof emailSuppression.$inferSelect.category;
