/** @file Deleting one's own account, see docs/adr/0025-account-deletion.md. */

import { getCurrentAuthEndpointContext } from "@better-auth/core/context";
import { STRIPE_ERROR_CODES } from "@better-auth/stripe/client";
import {
  invitation,
  member,
  organization,
  user,
  type Database,
  type Organization,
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
const CONFIRMED_ORGANIZATIONS_HEADER = "X-Confirmed-Organizations";

/**
 * The organizations that decide whether and how a user can be deleted:
 * - `blocking`: others belong to them, and the user is the only owner
 * - `toDelete`: the user is the only member, so they go with the account
 * - `hasSharedOrganizations`: whether there are any that others belong to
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
    .orderBy(organization.name, organization.slug);

  return {
    blocking: rows
      .filter((r) => r.members > 1 && r.role === "owner" && r.owners === 1)
      .map((r) => r.organization),
    toDelete: rows.filter((r) => r.members === 1).map((r) => r.organization),
    hasSharedOrganizations: rows.some((r) => r.members > 1),
  };
}

/** With the slug, because names are not unique. */
const describe = ({ name, slug }: Organization) => `“${name}” (${slug})`;

function refuseSoleOwner(blocking: Organization[]) {
  if (blocking.length === 0) return;
  const names = blocking.map(describe).join(", ");
  throw new APIError("BAD_REQUEST", {
    code: "SOLE_OWNER",
    message: `You are the only owner of ${names}. ${
      blocking.length === 1
        ? "Make someone else an owner or delete the workspace first."
        : "For each of these workspaces, make someone else an owner or delete it first."
    }`,
  });
}

function requireUnchanged(isUnchanged: boolean) {
  if (isUnchanged) return;
  throw new APIError("CONFLICT", {
    code: "ORGANIZATIONS_CHANGED",
    message: "Your workspaces have changed. Check the list and try again.",
  });
}

/**
 * Better Auth's `beforeDelete`, which runs once the session has proved fresh. It
 * deletes the account itself, because Better Auth would do so in several writes
 * without a transaction, and organizations could change in between. Better Auth then
 * finds nothing left, and clears the cookies. So `databaseHooks` for deleting a user,
 * session or linked account do not run: use `afterDelete`.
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

  // Before the hooks, so that these refusals do not cost anyone their open checkout
  const checked = await findOrganizationsForDeletion(db, id);
  refuseSoleOwner(checked.blocking);
  requireUnchanged(checked.toDelete.every((o) => confirmed.includes(o.id)));

  // Typed as partial, but this runs inside the endpoint
  const ctx = getCurrentAuthEndpointContext() as GenericEndpointContext;
  // The Stripe plugin has added its check for a live subscription to these
  const { organizationHooks: hooks } = ctx.context.getPlugin("organization")!
    .options as OrganizationOptions;
  const deleter = ctx.context.session!.user;
  for (const org of checked.toDelete) {
    try {
      await hooks?.beforeDeleteOrganization?.(
        { organization: org, user: deleter },
        ctx,
      );
    } catch (error) {
      if (!isAPIError(error)) throw error;
      // Better Auth's text says "organization", and the app cannot reword it once it
      // follows a name
      const provider = STRIPE_ERROR_CODES.ORGANIZATION_HAS_ACTIVE_SUBSCRIPTION;
      const { code, message = "This workspace could not be deleted." } =
        error.body ?? {};
      const reason =
        code === provider.code && message === provider.message
          ? "This workspace’s subscription must end first."
          : message;
      throw new APIError(error.status, {
        ...error.body,
        message: `${describe(org)}: ${reason}`,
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
    refuseSoleOwner(current.blocking);
    // A first checkout creates the customer, whose checkouts nobody has expired
    requireUnchanged(
      current.toDelete.every((org) =>
        checked.toDelete.some(
          (o) => o.id === org.id && o.stripeCustomerId === org.stripeCustomerId,
        ),
      ),
    );

    await tx.delete(organization).where(
      inArray(
        organization.id,
        current.toDelete.map((o) => o.id),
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
    return current.toDelete;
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
