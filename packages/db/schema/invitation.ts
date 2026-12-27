// Better Auth invitation system for organization invites

import { sql } from "drizzle-orm";
import {
  index,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { newAuthId } from "./id";
import { organization } from "./organization";
import { user } from "./user";

/**
 * Invites to organizations, past ones included.
 *
 * `acceptedAt` and `rejectedAt` are available for application hooks. Better
 * Auth updates `status` but does not populate these extra fields.
 */
export const invitation = snakeCase.table(
  "invitation",
  {
    id: text()
      .primaryKey()
      .$defaultFn(() => newAuthId("invitation")),
    email: text().notNull(),
    inviterId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    role: text().notNull(),
    status: text().default("pending").notNull(),
    expiresAt: timestamp({ withTimezone: true, mode: "date" }).notNull(),
    acceptedAt: timestamp({ withTimezone: true, mode: "date" }),
    rejectedAt: timestamp({ withTimezone: true, mode: "date" }),
    createdAt: timestamp({ withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp({ withTimezone: true, mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    // Stops concurrent invites from both landing. Only for pending rows, as Better
    // Auth adds a row for each new invite. Expiry leaves a row pending, so
    // apps/api/lib/invitations.ts cancels it before a re-invite. See
    // docs/adr/0012-organization-invitations.md.
    // The condition is written out as in the migration. `${table.status}` leaves
    // out the table name, so Drizzle Kit would drop and recreate the index.
    uniqueIndex("invitation_pending_org_email_unique")
      .on(table.organizationId, table.email)
      .where(sql`"invitation"."status" = 'pending'`),
    index("invitation_email_idx").on(table.email),
    index("invitation_inviter_id_idx").on(table.inviterId),
    index("invitation_organization_id_idx").on(table.organizationId),
  ],
);

export type Invitation = typeof invitation.$inferSelect;
export type NewInvitation = typeof invitation.$inferInsert;
