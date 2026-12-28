/** @file Deleting one's own account, see docs/adr/0025-account-deletion.md. */

import { getCurrentAuthEndpointContext } from "@better-auth/core/context";
import {
  invitation,
  member,
  organization,
  user,
  type Database,
} from "@repo/db";
import type { GenericEndpointContext, User } from "better-auth";
import { APIError, isAPIError } from "better-auth/api";
import type { OrganizationOptions } from "better-auth/plugins";
import { count, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { lockOrganizations } from "./last-owner";

/**
 * IDs of the organizations that the page said would be deleted too, separated by
 * commas, or empty. Required, because one can become the person's alone while the
 * page is open. A header, because Better Auth drops unknown fields of the body.
 */
const CONFIRMED_ORGANIZATIONS_HEADER = "X-Delete-Organizations";

/**
 * The organizations that decide whether and how a user can be deleted:
 * - `blocking`: others belong to them, and the user is the only owner
 * - `deletable`: the user is the only member, so they go with the account
 * - `hasShared`: whether there are any that others belong to
 */
export async function findOrganizationsForDeletion(
  db: Pick<Database, "select">,
  userId: string,
) {
  const own = alias(member, "own");
  const rows = await db
    .select({
      organization,
      role: own.role,
      members: count(),
      owners: sql`count(*) filter (where ${member.role} = 'owner')`.mapWith(
        Number,
      ),
    })
    .from(own)
    .innerJoin(organization, eq(organization.id, own.organizationId))
    .innerJoin(member, eq(member.organizationId, own.organizationId))
    .where(eq(own.userId, userId))
    .groupBy(organization.id, own.role)
    .orderBy(organization.name, organization.id);

  return {
    blocking: rows
      .filter((r) => r.members > 1 && r.role === "owner" && r.owners === 1)
      .map((r) => r.organization),
    deletable: rows.filter((r) => r.members === 1).map((r) => r.organization),
    hasShared: rows.some((r) => r.members > 1),
  };
}

type OrganizationsForDeletion = Awaited<
  ReturnType<typeof findOrganizationsForDeletion>
>;

function refuseSoleOwner({ blocking }: OrganizationsForDeletion) {
  if (blocking.length === 0) return;
  const names = blocking.map(({ name }) => `“${name}”`).join(", ");
  throw new APIError("BAD_REQUEST", {
    code: "SOLE_OWNER",
    message: `You are the only owner of ${names}. Make someone else an owner, or delete the organization, first.`,
  });
}

/**
 * Better Auth's `beforeDelete`, which runs once the session has proved fresh. It
 * deletes the account itself, because Better Auth would do so in several writes
 * without a transaction, and organizations could change in between. Better Auth then
 * finds nothing left, and clears the cookies. So `databaseHooks` for deleting a user
 * or a session do not run: use `afterDelete`.
 */
export async function deleteAccount(
  db: Database,
  { id, email, emailVerified }: User,
  request: Request | undefined,
) {
  const confirmed = request?.headers
    .get(CONFIRMED_ORGANIZATIONS_HEADER)
    ?.split(",");
  if (!confirmed) {
    throw new APIError("BAD_REQUEST", {
      code: "CONFIRMATION_REQUIRED",
      message: `Confirm with the ${CONFIRMED_ORGANIZATIONS_HEADER} header`,
    });
  }

  const requireUnchanged = (isUnchanged: boolean) => {
    if (isUnchanged) return;
    throw new APIError("CONFLICT", {
      code: "ORGANIZATIONS_CHANGED",
      message: "Your organizations have changed. Check the list and try again.",
    });
  };

  // Before the hooks, so that these refusals do not cost anyone their open checkout
  const checked = await findOrganizationsForDeletion(db, id);
  refuseSoleOwner(checked);
  requireUnchanged(checked.deletable.every((o) => confirmed.includes(o.id)));

  // Typed as partial, but this runs inside the endpoint
  const ctx = getCurrentAuthEndpointContext() as GenericEndpointContext;
  // The Stripe plugin has added its check for a live subscription to these
  const { organizationHooks: hooks } = ctx.context.getPlugin("organization")!
    .options as OrganizationOptions;
  const deleter = ctx.context.session!.user;
  for (const org of checked.deletable) {
    try {
      await hooks?.beforeDeleteOrganization?.(
        { organization: org, user: deleter },
        ctx,
      );
    } catch (error) {
      if (!isAPIError(error)) throw error;
      throw new APIError("BAD_REQUEST", {
        code: error.body?.code,
        message: `“${org.name}”: ${error.body?.message}`,
        organizationId: org.id,
      });
    }
  }

  const deleted = await db.transaction(async (tx) => {
    // Stops the user from joining an organization, so the list below is final
    const [locked] = await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, id))
      .for("update");
    // Another request was faster. The address may belong to a new account by now
    if (!locked) return [];
    const memberships = await tx
      .select({ id: member.organizationId })
      .from(member)
      .where(eq(member.userId, id));
    await lockOrganizations(
      tx,
      memberships.map((m) => m.id),
    );

    const current = await findOrganizationsForDeletion(tx, id);
    refuseSoleOwner(current);
    // A first checkout creates the customer, whose checkouts nobody has expired
    requireUnchanged(
      current.deletable.every((org) =>
        checked.deletable.some(
          (o) => o.id === org.id && o.stripeCustomerId === org.stripeCustomerId,
        ),
      ),
    );

    await tx.delete(organization).where(
      inArray(
        organization.id,
        current.deletable.map((o) => o.id),
      ),
    );
    // As when a member leaves, or a new account with this address could use one to
    // get back in. An unverified address may be someone else's.
    if (emailVerified) {
      await tx
        .delete(invitation)
        .where(eq(invitation.email, email.toLowerCase()));
    }
    // Cascades to sessions, linked accounts, passkeys, memberships and the
    // invitations the user sent
    await tx.delete(user).where(eq(user.id, id));
    return current.deletable;
  });

  // The account is gone, so a failure is for an operator, not an answer
  for (const org of deleted) {
    try {
      await hooks?.afterDeleteOrganization?.(
        { organization: org, user: deleter },
        ctx,
      );
    } catch (error) {
      ctx.context.logger.error(
        `Failed to clean up after deleting organization ${org.id}`,
        error,
      );
    }
  }
}
