/**
 * @file Rules for organization invitations that Better Auth's organization
 * plugin does not enforce. See docs/adr/0012-organization-invitations.md.
 */

import { invitation, member, type Database } from "@repo/db";
import { BASE_ERROR_CODES, type GenericEndpointContext } from "better-auth";
import { APIError, getSessionFromCtx } from "better-auth/api";
// The server entry points do not export it. Bundling adds only the codes.
import { ORGANIZATION_ERROR_CODES } from "better-auth/client/plugins";
import type { OrganizationOptions } from "better-auth/plugins";
import {
  and,
  DrizzleQueryError,
  eq,
  inArray,
  isNull,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";

import { findMemberRole } from "./membership";

/** Creates invitations, and resends them with `resend: true`. */
export const INVITE_MEMBER_PATH = "/organization/invite-member";

export const INVITATION_EXPIRES_IN_DAYS = 7;

/** The only role an invitation can grant. */
const INVITED_ROLE = "member";

type OrganizationHooks = NonNullable<OrganizationOptions["organizationHooks"]>;

export function canManageInvitations(role: string | undefined): boolean {
  return role === "owner" || role === "admin";
}

/**
 * SQL condition for a pending invitation that cannot be accepted at the given
 * time: it has expired, its inviter has left, or it grants another role.
 */
export function unusableInvitationCondition(db: Database, at = new Date()) {
  const inviter = db
    .select({ id: member.id })
    .from(member)
    .where(
      and(
        eq(member.organizationId, invitation.organizationId),
        eq(member.userId, invitation.inviterId),
      ),
    );
  return sql<boolean>`(${or(
    lte(invitation.expiresAt, at),
    ne(invitation.role, INVITED_ROLE),
    isNull(sql`(${inviter})`),
  )})`;
}

/**
 * Refuses callers and roles that must not invite, and returns what the limits
 * count. Runs in `hooks.before` rather than in the plugin's
 * `beforeCreateInvitation`, which a resend skips.
 *
 * The body is not validated yet: a missing organization is left to the endpoint,
 * which rejects it.
 */
export async function authorizeInvite(
  db: Database,
  ctx: GenericEndpointContext,
) {
  const session = await getSessionFromCtx(ctx);
  if (!session) {
    throw new APIError("UNAUTHORIZED", { message: "Authentication required" });
  }

  // Anyone can sign up with an address they don't own, or with none. Anonymous
  // users get a placeholder address, which a code printed in development verifies.
  if (!session.user.emailVerified || session.user.isAnonymous) {
    throw new APIError("FORBIDDEN", {
      code: BASE_ERROR_CODES.EMAIL_NOT_VERIFIED.code,
      message: "Verify your email address to invite people",
    });
  }

  const organizationId: unknown =
    // The same fallback as the endpoint's
    ctx.body?.organizationId || session.session.activeOrganizationId;
  if (typeof organizationId !== "string") return undefined;

  // Before the limits, so that outsiders cannot use them up.
  if (
    !canManageInvitations(
      await findMemberRole(db, organizationId, session.user.id),
    )
  ) {
    throw APIError.from(
      "FORBIDDEN",
      ORGANIZATION_ERROR_CODES.YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION,
    );
  }

  if (ctx.body?.role !== INVITED_ROLE) {
    throw APIError.from(
      "FORBIDDEN",
      ORGANIZATION_ERROR_CODES.YOU_ARE_NOT_ALLOWED_TO_INVITE_USER_WITH_THIS_ROLE,
    );
  }

  return { organizationId, senderId: session.user.id };
}

/**
 * Refuses to resend when nothing is pending, for which Better Auth would create a
 * new invitation. A manager with an outdated list would then invite again someone
 * who has declined, or whose invitation was canceled.
 *
 * The address is enough to find it: an organization has one pending invitation
 * per address, expired ones included.
 */
export async function requirePendingInvitation(
  db: Database,
  organizationId: string,
  email: string,
): Promise<void> {
  const pending = await db.query.invitation.findFirst({
    columns: { id: true },
    where: (i, { and, eq }) =>
      and(
        eq(i.organizationId, organizationId),
        eq(i.email, email),
        eq(i.status, "pending"),
      ),
  });
  if (!pending) {
    throw new APIError("BAD_REQUEST", {
      code: ORGANIZATION_ERROR_CODES.INVITATION_NOT_FOUND.code,
      message: `The invitation to ${email} is no longer pending`,
    });
  }
}

/**
 * Makes room for a new invitation. Expiry leaves the row pending, and resending
 * one whose inviter has left would extend an invitation nobody can accept.
 */
export async function cancelUnusableInvitations(
  db: Database,
  organizationId: string,
  email: string,
): Promise<void> {
  // A minute early, or an invitation could expire between this and Better Auth's
  // own check, and then block the new one.
  const soon = new Date(Date.now() + 60_000);
  await db
    .update(invitation)
    .set({ status: "canceled" })
    .where(
      and(
        eq(invitation.organizationId, organizationId),
        eq(invitation.email, email),
        eq(invitation.status, "pending"),
        unusableInvitationCondition(db, soon),
      ),
    );
}

/**
 * Moves an invitation out of `pending`, or refuses. Better Auth writes the same
 * status again right after, but without a condition, and would overwrite an
 * acceptance that came in since it read the invitation.
 */
async function claimPending(
  db: Database,
  id: string,
  status: "canceled" | "rejected",
) {
  const claimed = await db
    .update(invitation)
    .set({ status })
    .where(and(eq(invitation.id, id), eq(invitation.status, "pending")))
    .returning({ id: invitation.id });
  if (claimed.length === 0) throw invitationNotFound();
}

const invitationNotFound = () =>
  APIError.from("BAD_REQUEST", ORGANIZATION_ERROR_CODES.INVITATION_NOT_FOUND);

export function invitationHooks(db: Database): OrganizationHooks {
  return {
    // `/organization/get-invitation` refuses it when the inviter has left, but
    // accepting does not. Resending does not change the role of an invitation,
    // so the check in `authorizeInvite()` is not enough.
    beforeAcceptInvitation: async ({ invitation, user }) => {
      const { organizationId, inviterId, role } = invitation;
      if (
        role !== INVITED_ROLE ||
        !(await findMemberRole(db, organizationId, inviterId))
      ) {
        throw invitationNotFound();
      }
      // The plugin would claim the invitation, fail to add the member, and make it
      // pending again, even if the member was removed in between.
      if (await findMemberRole(db, organizationId, user.id)) {
        throw APIError.from(
          "BAD_REQUEST",
          ORGANIZATION_ERROR_CODES.USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION,
        );
      }
    },
    beforeCancelInvitation: ({ invitation }) =>
      claimPending(db, invitation.id, "canceled"),
    beforeRejectInvitation: ({ invitation }) =>
      claimPending(db, invitation.id, "rejected"),
    // A member can have a pending invitation, see ADR-0012, which must not let them
    // back in. Nor must one being accepted right now: if that fails, the plugin
    // makes it pending again, but only while it is still `accepted`.
    beforeRemoveMember: async ({ user, organization }) => {
      await db
        .update(invitation)
        .set({ status: "canceled" })
        .where(
          and(
            eq(invitation.organizationId, organization.id),
            eq(invitation.email, user.email),
            inArray(invitation.status, ["pending", "accepted"]),
          ),
        );
    },
  };
}

/**
 * Whether the error is the loser of two concurrent invites to one address. Both
 * passed Better Auth's check, and only the index stopped the second.
 */
export function isDuplicateInvitationError(error: unknown): boolean {
  return (
    error instanceof DrizzleQueryError &&
    error.cause !== undefined &&
    "constraint" in error.cause &&
    error.cause.constraint === "invitation_pending_org_email_unique"
  );
}
