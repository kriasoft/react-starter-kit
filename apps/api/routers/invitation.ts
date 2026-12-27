import { invitation, member, organization } from "@repo/db";
import { and, desc, eq, isNull, not } from "drizzle-orm";

import { unusableInvitationCondition } from "../lib/invitations.js";
import { canManageInvitations } from "../lib/membership.js";
import {
  organizationProcedure,
  protectedProcedure,
  router,
} from "../lib/trpc.js";

export const invitationRouter = router({
  // Not Better Auth's `listInvitations`, which caps the rows but mixes statuses
  // in no particular order: past invitations would crowd out pending ones.
  listPending: organizationProcedure.query(async ({ ctx }) => {
    // Members get an empty list, not an error: every member's page asks, and the
    // answer tells the UI whether to show invitations.
    if (!canManageInvitations(ctx.memberRole)) {
      return { canManage: false, invitations: [] };
    }

    // Not paginated. Expired invitations stay listed, so a manager can resend or cancel them.
    const invitations = await ctx.db
      .select({
        id: invitation.id,
        email: invitation.email,
        expiresAt: invitation.expiresAt,
        // Whether the link still works. When it does not, a resend issues a new one.
        isUsable: not(unusableInvitationCondition(ctx.db)).mapWith(Boolean),
      })
      .from(invitation)
      .where(
        and(
          eq(invitation.organizationId, ctx.organizationId),
          eq(invitation.status, "pending"),
        ),
      )
      .orderBy(desc(invitation.createdAt), desc(invitation.id));

    return { canManage: true, invitations };
  }),

  // Invitations the caller can accept. Not Better Auth's `listUserInvitations`,
  // which fails for an unverified address and includes ones that cannot be
  // accepted, such as expired ones.
  listReceived: protectedProcedure.query(({ ctx }) => {
    // An unverified address may be someone else's.
    if (!ctx.user.emailVerified) return [];

    return ctx.db
      .select({
        id: invitation.id,
        organizationId: invitation.organizationId,
        organizationName: organization.name,
        organizationSlug: organization.slug,
      })
      .from(invitation)
      .innerJoin(organization, eq(organization.id, invitation.organizationId))
      .leftJoin(
        member,
        and(
          eq(member.organizationId, invitation.organizationId),
          eq(member.userId, ctx.user.id),
        ),
      )
      .where(
        and(
          eq(invitation.email, ctx.user.email.toLowerCase()),
          eq(invitation.status, "pending"),
          not(unusableInvitationCondition(ctx.db)),
          isNull(member.id), // Not a member yet
        ),
      )
      .orderBy(desc(invitation.createdAt), desc(invitation.id));
  }),
});
