import { invitation, member, organization } from "@repo/db";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, isNull, not } from "drizzle-orm";
import { z } from "zod";

import {
  canManageInvitations,
  unusableInvitationCondition,
} from "../lib/invitations.js";
import { findMemberRole } from "../lib/membership.js";
import { protectedProcedure, router } from "../lib/trpc.js";

export const invitationRouter = router({
  // Not Better Auth's `listInvitations`, which caps the rows but mixes statuses
  // in no particular order: past invitations would crowd out pending ones.
  listPending: protectedProcedure
    .input(z.object({ organizationId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const { organizationId } = input;
      const role = await findMemberRole(ctx.db, organizationId, ctx.user.id);
      if (!role) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Not a member of this organization",
        });
      }

      // Members get an answer rather than an error, because every member's page
      // asks. It is also how the UI knows whether to show the invitations.
      if (!canManageInvitations(role)) {
        return { canManage: false, invitations: [] };
      }

      // Not paginated: Better Auth limits the live ones, and an expired one stays
      // listed so that a manager can resend or cancel it.
      const invitations = await ctx.db
        .select({
          id: invitation.id,
          email: invitation.email,
          expiresAt: invitation.expiresAt,
          /** False if the link no longer works, and only a resend can help. */
          isUsable: not(unusableInvitationCondition(ctx.db)).mapWith(Boolean),
        })
        .from(invitation)
        .where(
          and(
            eq(invitation.organizationId, organizationId),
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
    // Anyone can sign up with an address they don't own.
    if (!ctx.user.emailVerified) return [];

    return ctx.db
      .select({
        id: invitation.id,
        organizationId: invitation.organizationId,
        organizationName: organization.name,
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
