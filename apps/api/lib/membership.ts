import type { Database } from "@repo/db";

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
    where: (m, { and, eq }) =>
      and(eq(m.organizationId, organizationId), eq(m.userId, userId)),
  });
  return row?.role;
}
