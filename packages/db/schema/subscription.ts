// Stripe subscription state for the @better-auth/stripe plugin, kept up to date by
// `apps/api/lib/subscription-sync.ts`.
// referenceId is an organization.id. No foreign key, because the plugin also
// allows user IDs, which this project refuses (ADR-0013). Deleting an organization
// removes its rows in `apps/api/lib/organization-hooks.ts`.

import {
  boolean,
  index,
  integer,
  snakeCase,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

import { newAuthId } from "./id";

export const subscription = snakeCase.table(
  "subscription",
  {
    id: text()
      .primaryKey()
      .$defaultFn(() => newAuthId("subscription")),
    plan: text().notNull(),
    referenceId: text().notNull(),
    stripeCustomerId: text(),
    stripeSubscriptionId: text().unique(
      "subscription_stripeSubscriptionId_unique",
    ),
    status: text().default("incomplete").notNull(),
    periodStart: timestamp({ withTimezone: true, mode: "date" }),
    periodEnd: timestamp({ withTimezone: true, mode: "date" }),
    trialStart: timestamp({ withTimezone: true, mode: "date" }),
    trialEnd: timestamp({ withTimezone: true, mode: "date" }),
    cancelAtPeriodEnd: boolean().default(false),
    cancelAt: timestamp({ withTimezone: true, mode: "date" }),
    canceledAt: timestamp({ withTimezone: true, mode: "date" }),
    endedAt: timestamp({ withTimezone: true, mode: "date" }),
    seats: integer(),
    billingInterval: text(),
    // Stripe schedule ID for a plan change deferred to period end; cleared
    // when the change is applied or canceled.
    stripeScheduleId: text(),
    createdAt: timestamp({ withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp({ withTimezone: true, mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("subscription_reference_id_idx").on(table.referenceId),
    index("subscription_stripe_customer_id_idx").on(table.stripeCustomerId),
  ],
);

export type Subscription = typeof subscription.$inferSelect;
export type NewSubscription = typeof subscription.$inferInsert;
