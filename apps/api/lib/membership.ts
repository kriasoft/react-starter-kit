import { member, type Database } from "@repo/db";
import { eq } from "drizzle-orm";

/**
 * Role of the user in the organization, or undefined for someone who is not a
 * member. Check it before reading or changing organization data on behalf of a
 * caller: neither an organization ID from the client nor the session's
 * `activeOrganizationId` proves membership.
 */
export async function findMemberRole(
  db: Database,
  organizationId: string,
  userId: string,
): Promise<string | undefined> {
  const row = await db.query.member.findFirst({
    columns: { role: true },
    where: { organizationId, userId },
  });
  return row?.role;
}

export const countMembers = (db: Database, organizationId: string) =>
  db.$count(member, eq(member.organizationId, organizationId));

/** Who may manage invitations: invite, resend and cancel. */
export function canManageInvitations(role: string | undefined): boolean {
  return role === "owner" || role === "admin";
}

/**
 * Who may change an organization's subscription. `authorizeReference` in
 * `stripe.ts` enforces it on every Stripe mutation; `billing.subscription`
 * reports it so the UI never offers a member an action that can only fail.
 * One predicate, so those two can't drift apart.
 */
export function canManageOrgBilling(role: string | undefined): boolean {
  return role === "owner" || role === "admin";
}
