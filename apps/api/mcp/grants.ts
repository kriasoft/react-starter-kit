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
import { and, desc, eq, exists, isNull, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { CONSENT_CLAIM } from "./oauth";

/** On whose behalf, and in which organization, an MCP client acts. */
export interface McpGrant {
  organizationId: string;
  organizationName: string;
  role: string;
  emailVerified: boolean;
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
  const { sub, azp, [CONSENT_CLAIM]: consentId } = claims;
  if (
    typeof sub !== "string" ||
    typeof azp !== "string" ||
    typeof consentId !== "string"
  ) {
    return undefined;
  }

  // Of the clients that share one, such as those of Gemini, see `gemini.ts`
  const registration = alias(oauthClient, "registration");
  const [grant] = await db
    .select({
      organizationId: member.organizationId,
      organizationName: organization.name,
      role: member.role,
      emailVerified: user.emailVerified,
    })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .innerJoin(member, eq(member.id, oauthConsent.referenceId))
    .innerJoin(user, eq(user.id, member.userId))
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(
      and(
        // Connecting again makes a new one, which must not revive an older token
        eq(oauthConsent.id, consentId),
        eq(oauthConsent.clientId, azp),
        eq(oauthConsent.userId, sub),
        eq(member.userId, sub),
        eq(oauthClient.disabled, false),
        or(
          isNull(oauthClient.clientDiscoveryId),
          exists(
            db
              .select({ id: registration.id })
              .from(registration)
              .where(
                and(
                  eq(registration.clientId, oauthClient.clientDiscoveryId),
                  eq(registration.disabled, false),
                ),
              ),
          ),
        ),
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
