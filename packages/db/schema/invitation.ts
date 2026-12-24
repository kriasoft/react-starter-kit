// Better Auth invitation system for organization invites

import { relations, sql } from "drizzle-orm";
import {
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { newAuthId } from "./id";
import { organization } from "./organization";
import { user } from "./user";

/**
 * Invitations table for Better Auth organization plugin.
 * Invites to organizations, past ones included.
 *
 * `acceptedAt` and `rejectedAt` are available for application hooks. Better
 * Auth updates `status` but does not populate these extra fields.
 */
export const invitation = pgTable(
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
    // One pending invitation per organization and address, so concurrent invites
    // cannot both land. Past ones are history: Better Auth adds a row for each new invite.
    // Expiry leaves a row pending, so apps/api/lib/invitations.ts cancels it
    // before a re-invite. See docs/adr/0012-organization-invitations.md.
    uniqueIndex("invitation_pending_org_email_unique")
      .on(table.organizationId, table.email)
      .where(sql`${table.status} = 'pending'`),
    index("invitation_email_idx").on(table.email),
    index("invitation_inviter_id_idx").on(table.inviterId),
    index("invitation_organization_id_idx").on(table.organizationId),
  ],
);

export type Invitation = typeof invitation.$inferSelect;
export type NewInvitation = typeof invitation.$inferInsert;

// —————————————————————————————————————————————————————————————————————————————
// Relations – Better Auth joins through these by name, see docs/auth/index.md
// —————————————————————————————————————————————————————————————————————————————

export const invitationRelations = relations(invitation, ({ one }) => ({
  inviter: one(user, {
    fields: [invitation.inviterId],
    references: [user.id],
  }),
  organization: one(organization, {
    fields: [invitation.organizationId],
    references: [organization.id],
  }),
}));
