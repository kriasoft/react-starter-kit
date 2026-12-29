/**
 * @file What a user has granted to MCP clients: what a token allows right now, and
 * the connections they can end.
 */

import {
  member,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
  organization,
  user,
  type Database,
} from "@repo/db";
import { and, desc, eq, lte } from "drizzle-orm";

import { MEMBER_CLAIM } from "./oauth";

/** On whose behalf, and in which organization, an MCP client acts. */
export interface McpGrant {
  organizationId: string;
  organizationName: string;
  role: string;
  emailVerified: boolean;
  isAnonymous: boolean;
}

/**
 * What a verified access token allows right now, or undefined if it no longer
 * allows anything. A token stays valid until it expires, so its claims only say
 * where to look.
 */
export async function findMcpGrant(
  db: Database,
  claims: Record<string, unknown>,
): Promise<McpGrant | undefined> {
  const { sub, azp, iat, [MEMBER_CLAIM]: memberId } = claims;
  if (
    typeof sub !== "string" ||
    typeof azp !== "string" ||
    typeof iat !== "number" ||
    typeof memberId !== "string"
  ) {
    return undefined;
  }

  const [grant] = await db
    .select({
      organizationId: member.organizationId,
      organizationName: organization.name,
      role: member.role,
      emailVerified: user.emailVerified,
      isAnonymous: user.isAnonymous,
    })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .innerJoin(member, eq(member.id, oauthConsent.referenceId))
    .innerJoin(user, eq(user.id, member.userId))
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(
      and(
        eq(oauthConsent.clientId, azp),
        eq(oauthConsent.userId, sub),
        eq(member.id, memberId),
        eq(member.userId, sub),
        eq(oauthClient.disabled, false),
        // Connecting again must not revive a token from before disconnecting. Both
        // times are in whole seconds.
        lte(oauthConsent.createdAt, new Date(iat * 1000)),
      ),
    )
    .limit(1);
  return grant;
}

/** Clients that the user has approved, with the organization of each approval. */
export const listMcpConnections = (db: Database, userId: string) =>
  db
    .select({
      id: oauthConsent.id,
      clientName: oauthClient.name,
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      connectedAt: oauthConsent.createdAt,
    })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .innerJoin(member, eq(member.id, oauthConsent.referenceId))
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(oauthConsent.userId, userId))
    .orderBy(desc(oauthConsent.createdAt), desc(oauthConsent.id));

/**
 * Ends a client's access at once: `findMcpGrant()` needs the consent. Not the
 * provider's `/oauth2/delete-consent`, which leaves the refresh tokens.
 */
export const disconnectMcpClient = (
  db: Database,
  { id, userId }: { id: string; userId: string },
) =>
  db.transaction(async (tx) => {
    const [consent] = await tx
      .delete(oauthConsent)
      .where(and(eq(oauthConsent.id, id), eq(oauthConsent.userId, userId)))
      .returning();
    if (!consent?.referenceId) return;
    await tx
      .delete(oauthRefreshToken)
      .where(
        and(
          eq(oauthRefreshToken.clientId, consent.clientId),
          eq(oauthRefreshToken.userId, userId),
          eq(oauthRefreshToken.referenceId, consent.referenceId),
        ),
      );
  });
