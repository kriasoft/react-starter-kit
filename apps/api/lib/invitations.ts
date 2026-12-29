/**
 * @file Rules for invitations and membership that Better Auth's organization
 * plugin does not enforce. See docs/adr/0012-organization-invitations.md and
 * docs/adr/0019-member-limits.md.
 */

import { getCurrentAuthEndpointContext } from "@better-auth/core/context";
import { planLimits } from "@repo/core";
import { invitation, member, type Database } from "@repo/db";
import { BASE_ERROR_CODES, type GenericEndpointContext } from "better-auth";
import { APIError, getSessionFromCtx } from "better-auth/api";
// Only the client entry exports the codes.
import { ORGANIZATION_ERROR_CODES } from "better-auth/client/plugins";
import type { OrganizationOptions } from "better-auth/plugins";
import {
  and,
  eq,
  gt,
  inArray,
  lte,
  ne,
  not,
  notExists,
  or,
  sql,
} from "drizzle-orm";

import {
  canManageInvitations,
  countMembers,
  findMemberRole,
} from "./membership";
import { findOrganizationPlan, MAX_MEMBERS } from "./plans";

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
 * time: it has expired, its inviter has left or rejoined since, or it grants
 * another role.
 */
export function unusableInvitationCondition(db: Database, at = new Date()) {
  const inviter = db
    .select({ id: member.id })
    .from(member)
    .where(
      and(
        eq(member.organizationId, invitation.organizationId),
        eq(member.userId, invitation.inviterId),
        // A rejoin is a new membership, which must not revive earlier invitations
        lte(member.createdAt, invitation.createdAt),
      ),
    );
  return sql<boolean>`(${or(
    lte(invitation.expiresAt, at),
    ne(invitation.role, INVITED_ROLE),
    notExists(inviter),
  )})`;
}

/**
 * Whether the user may invite as far as their address goes. An unverified one may be
 * someone else's. Anonymous users get a placeholder.
 */
export const hasOwnEmail = (user: {
  emailVerified: boolean;
  isAnonymous?: boolean | null;
}) => user.emailVerified && !user.isAnonymous;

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

  if (!hasOwnEmail(session.user)) {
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

async function findMemberLimit(db: Database, organizationId: string) {
  const { plan } = await findOrganizationPlan(db, organizationId);
  return planLimits[plan].members;
}

/**
 * How many places an organization has, and what holds them: members and usable
 * invitations, one each. An invitation to `recipient` is left out. After a
 * downgrade, more can be held than there are.
 */
export async function countPlaces(
  db: Database,
  organizationId: string,
  {
    enforcePlanLimits,
    recipient,
  }: { enforcePlanLimits: boolean; recipient?: string },
) {
  const limit = enforcePlanLimits
    ? await findMemberLimit(db, organizationId)
    : MAX_MEMBERS;
  // Before the members, so that one who joins in between is counted twice, not missed.
  // One whose invitation is claimed but not yet a member is missed, see ADR-0019.
  const pendingInvitations = await db.$count(
    invitation,
    and(
      eq(invitation.organizationId, organizationId),
      eq(invitation.status, "pending"),
      recipient === undefined ? undefined : ne(invitation.email, recipient),
      not(unusableInvitationCondition(db)),
    ),
  );
  const members = await countMembers(db, organizationId);
  return { limit, members, pendingInvitations };
}

/**
 * Refuses an invite or resend that the plan has no place for. The recipient's own
 * invitation is left out, so that a resend needs no second place.
 *
 * Only after `authorizeInvite`: the refusal reveals the plan's limit.
 */
export async function requirePlaceForInvite(
  db: Database,
  organizationId: string,
  email: string,
): Promise<void> {
  const { limit, members, pendingInvitations } = await countPlaces(
    db,
    organizationId,
    { enforcePlanLimits: true, recipient: email },
  );
  if (members + pendingInvitations < limit) return;

  throw new APIError("FORBIDDEN", {
    code: ORGANIZATION_ERROR_CODES.ORGANIZATION_MEMBERSHIP_LIMIT_REACHED.code,
    message: `No free places: your plan's member limit is ${limit}, and pending invitations count.`,
  });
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

export function invitationHooks(
  db: Database,
  { enforcePlanLimits }: { enforcePlanLimits: boolean },
): OrganizationHooks {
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
    // The plugin's `get-invitation` refuses an invitation whose inviter has left, but
    // its accept does not. This applies the same rule as replacement, which also
    // covers a stored role: a resend keeps it, so one from before the role rule can
    // grant more than `member`.
    beforeAcceptInvitation: async ({
      invitation: { id, organizationId },
      user,
    }) => {
      if (!(await isUsable(db, id))) throw invitationNotFound();
      // The plugin has no membership check. It would claim the invitation, fail to
      // add a second membership (one per user and organization), and restore the
      // invitation to pending, so the member could accept again.
      if (await findMemberRole(db, organizationId, user.id)) {
        throw APIError.from(
          "BAD_REQUEST",
          ORGANIZATION_ERROR_CODES.USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION,
        );
      }
      // Here and not in the plugin's `membershipLimit`, which is checked before this
      // hook: a member, or the holder of an unusable invitation, would be told that
      // the organization is full. The plugin has not claimed the invitation yet, so
      // it stays pending.
      if (
        enforcePlanLimits &&
        (await countMembers(db, organizationId)) >=
          (await findMemberLimit(db, organizationId))
      ) {
        throw new APIError("FORBIDDEN", {
          code: ORGANIZATION_ERROR_CODES.ORGANIZATION_MEMBERSHIP_LIMIT_REACHED
            .code,
          message:
            "This organization has no room for new members right now. You can still use this invitation until it expires: ask the person who invited you to make room, then try again.",
        });
      }
    },
    beforeCancelInvitation: ({ invitation }) =>
      claimPending(db, invitation.id, "canceled"),
    beforeRejectInvitation: ({ invitation }) =>
      claimPending(db, invitation.id, "rejected"),
    // The plugin accepts a comma-separated list of roles. The app reads one role, so
    // a list would make the API and the Members page disagree.
    beforeUpdateMemberRole: async ({ newRole }) => {
      if (newRole.includes(",")) {
        throw new APIError("BAD_REQUEST", {
          message: "A member can have only one role",
        });
      }
    },
    // A removed member must not get back in through their invitations (ADR-0012).
    // Accepting one that is under way is covered too: if it fails, the plugin
    // restores it to pending, unless it was canceled meanwhile.
    beforeRemoveMember: ({ user, organization }) =>
      cancelInvitationsTo(db, organization.id, user.email),
  };
}

/**
 * Cancels the caller's invitations to the organization they are about to leave,
 * or one could let them back in. Accepted ones too: a failed activation would
 * otherwise restore one to pending. Runs in `hooks.before`, because the plugin has
 * no hook for leaving, and cancelling afterwards would leave a user who has left
 * still holding the invitation.
 *
 * A non-member is refused, as the endpoint would refuse them. An unverified
 * address may be someone else's, whose invitation they must not cancel.
 * Refusing rather than returning also stops a concurrent acceptance from creating a
 * membership that leaves without its invitation being canceled.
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
  if (!(await findMemberRole(db, organizationId, session.user.id))) {
    throw APIError.from(
      "BAD_REQUEST",
      ORGANIZATION_ERROR_CODES.MEMBER_NOT_FOUND,
    );
  }

  await cancelInvitationsTo(db, organizationId, session.user.email);
}

/** Cancels the invitations to an address, including one being accepted. */
async function cancelInvitationsTo(
  db: Database,
  organizationId: string,
  email: string,
): Promise<void> {
  await db
    .update(invitation)
    .set({ status: "canceled" })
    .where(
      and(
        eq(invitation.organizationId, organizationId),
        eq(invitation.email, email),
        inArray(invitation.status, ["pending", "accepted"]),
      ),
    );
}

/** Whether the invitation can still be accepted, by the rule replacement uses. */
async function isUsable(db: Database, id: string): Promise<boolean> {
  const [row] = await db
    .select({ id: invitation.id })
    .from(invitation)
    .where(and(eq(invitation.id, id), not(unusableInvitationCondition(db))));
  return row !== undefined;
}
