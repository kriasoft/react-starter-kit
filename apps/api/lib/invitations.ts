/**
 * @file Rules for organization invitations that Better Auth's organization
 * plugin does not enforce. See docs/adr/0012-organization-invitations.md.
 */

import { getCurrentAuthEndpointContext } from "@better-auth/core/context";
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
  gt,
  inArray,
  lte,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";

import { canManageInvitations, findMemberRole } from "./membership";

/** Creates invitations, and resends them with `resend: true`. */
export const INVITE_MEMBER_PATH = "/organization/invite-member";

/** Unlike a removal, runs none of the plugin's `organizationHooks`. */
export const LEAVE_ORGANIZATION_PATH = "/organization/leave";

export const INVITATION_EXPIRES_IN_DAYS = 7;

/** The only role an invitation can grant. */
const INVITED_ROLE = "member";

type OrganizationHooks = NonNullable<OrganizationOptions["organizationHooks"]>;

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
    notExists(inviter),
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
 * Marks a pending invitation that can no longer be accepted as expired. Better
 * Auth would extend it on a resend, or refuse a new one because of it. Expired
 * ones it ignores, and `beforeCreateInvitation` replaces them.
 */
export async function expireUnusableInvitations(
  db: Database,
  organizationId: string,
  email: string,
): Promise<void> {
  const now = new Date();
  // A minute early, or an invitation could expire between this and Better Auth's
  // own check, and then block the new one.
  const soon = new Date(now.getTime() + 60_000);
  await db
    .update(invitation)
    .set({ expiresAt: now })
    .where(
      and(
        eq(invitation.organizationId, organizationId),
        eq(invitation.email, email),
        eq(invitation.status, "pending"),
        gt(invitation.expiresAt, now),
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
    // Replaces an expired invitation, which still holds the unique index. Here and
    // not earlier, because the plugin's own checks, such as `invitationLimit`,
    // could then refuse the new one after the old one is gone.
    beforeCreateInvitation: async ({
      invitation: { organizationId, email },
    }) => {
      const replaced = await db
        .update(invitation)
        .set({ status: "canceled" })
        .where(
          and(
            eq(invitation.organizationId, organizationId),
            eq(invitation.email, email),
            eq(invitation.status, "pending"),
            lte(invitation.expiresAt, new Date()),
          ),
        )
        .returning({ id: invitation.id });
      // Better Auth creates an invitation when a resend finds none pending. From
      // an outdated list, that would invite again someone who has declined, or
      // whose invitation was canceled. A check before the endpoint could miss an
      // answer that comes in between.
      if (
        replaced.length === 0 &&
        getCurrentAuthEndpointContext().body?.resend
      ) {
        throw new APIError("BAD_REQUEST", {
          code: ORGANIZATION_ERROR_CODES.INVITATION_NOT_FOUND.code,
          message: `The invitation to ${email} is no longer pending`,
        });
      }
    },
    // `/organization/get-invitation` refuses one whose inviter has left, but accepting
    // does not. An invitation stored before the role rule keeps its role on resend,
    // so `authorizeInvite()` cannot cover it.
    beforeAcceptInvitation: async ({ invitation, user }) => {
      const { organizationId, inviterId, role } = invitation;
      if (
        role !== INVITED_ROLE ||
        !(await findMemberRole(db, organizationId, inviterId))
      ) {
        throw invitationNotFound();
      }
      // The plugin has no membership check. It would claim the invitation, fail to
      // add a second membership (one per user and organization), and restore the
      // invitation to pending, so the member could accept again.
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
    // back in. Nor must one being accepted: if that fails, the plugin restores it to
    // pending, unless it has been canceled meanwhile.
    beforeRemoveMember: ({ user, organization }) =>
      cancelInvitationsTo(db, organization.id, user.email, [
        "pending",
        "accepted",
      ]),
  };
}

/**
 * Cancels the caller's pending invitations to the organization they are about to
 * leave, or one could let them back in. Runs in `hooks.before`, because the plugin
 * has no hook for leaving. Afterwards would be too late: if it failed, the user
 * would have left and still hold the invitation.
 *
 * Only for a member: anyone can sign up with an address they don't own, and must
 * not cancel an invitation sent to it.
 */
export async function cancelInvitationsBeforeLeave(
  db: Database,
  ctx: GenericEndpointContext,
): Promise<void> {
  // Fails closed: a session that cannot be read here may still be read by the
  // endpoint, which would then leave without the cancellation
  const session = await getSessionFromCtx(ctx);
  if (!session) {
    throw new APIError("UNAUTHORIZED", { message: "Authentication required" });
  }
  const organizationId: unknown = ctx.body?.organizationId;
  if (typeof organizationId !== "string") return; // The endpoint rejects it
  if (!(await findMemberRole(db, organizationId, session.user.id))) return;

  await cancelInvitationsTo(db, organizationId, session.user.email, [
    "pending",
  ]);
}

async function cancelInvitationsTo(
  db: Database,
  organizationId: string,
  email: string,
  statuses: ("pending" | "accepted")[],
): Promise<void> {
  await db
    .update(invitation)
    .set({ status: "canceled" })
    .where(
      and(
        eq(invitation.organizationId, organizationId),
        eq(invitation.email, email),
        inArray(invitation.status, statuses),
      ),
    );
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
