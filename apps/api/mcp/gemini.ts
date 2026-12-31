/**
 * @file The Gemini app, which has a client ID for each Google account. An operator
 * registers Gemini once, and this recognizes the IDs, without asking Google.
 * See docs/adr/0031-mcp-server.md.
 */

import type { McpOptions } from "@better-auth/mcp";
import {
  oauthClient,
  oauthClientResource,
  oauthConsent,
  type Database,
} from "@repo/db";
import { and, eq, lt, notExists } from "drizzle-orm";

type Extension = NonNullable<McpOptions["extensions"]>[number];
type ClientDiscovery = Exclude<
  NonNullable<Extension["clientDiscovery"]>,
  unknown[]
>;

/**
 * The client ID of the operator's registration, and the `clientDiscoveryId` of the
 * clients saved under it. It has no redirect URI, so nobody can connect with it.
 */
export const GEMINI_ID = "gemini";

/**
 * As observed in December 2026. Google does not document it. Exact, because Google's
 * account linking also serves other products, and each part ends up in a redirect URI.
 */
const GEMINI_CLIENT_ID =
  /^https:\/\/accountlinking\.google\.com\/clientidmetadata\/user_bound_provider\/(user_bound_custom-mcp-[0-9a-f]{24})$/;

/** The one address that Gemini uses of the six in its metadata document. */
function getRedirectUri(clientId: string): string | undefined {
  const account = GEMINI_CLIENT_ID.exec(clientId)?.[1];
  return account && `https://oauth-redirect.googleusercontent.com/r/${account}`;
}

/**
 * Tells the provider who a Gemini ID belongs to. It only reads: the provider asks on
 * anonymous requests too, so a client is saved by `saveGeminiClient()` instead.
 */
export const geminiDiscovery: ClientDiscovery = {
  id: GEMINI_ID,
  matches: (clientId) => GEMINI_CLIENT_ID.test(clientId),
  async resolve(ctx, clientId, saved) {
    const redirectUri = getRedirectUri(clientId);
    const registration = await ctx.context.adapter.findOne<
      NonNullable<typeof saved>
    >({
      model: "oauthClient",
      where: [{ field: "clientId", value: GEMINI_ID }],
    });
    if (!registration || !redirectUri) return null;
    return {
      // Keeps the registration's own ID until the client is saved, because the
      // provider looks up by it which server the client may ask tokens for
      ...registration,
      ...(saved && { clientId }),
      redirectUris: [redirectUri],
      // An operator can disable Gemini, or a single account's
      disabled: Boolean(registration.disabled || saved?.disabled),
    };
  },
};

/**
 * Saves the client that a user is approving, which the consent and tokens refer to.
 * Does nothing for other clients. Call it only once the provider has verified the
 * signed request, which it signs after checking the client and the redirect URI.
 */
export async function saveGeminiClient(
  db: Database,
  clientId: string,
): Promise<void> {
  const redirectUri = getRedirectUri(clientId);
  if (!redirectUri) return;
  await db.transaction(async (tx) => {
    const registration = await tx.query.oauthClient.findFirst({
      columns: { name: true },
      where: { clientId: GEMINI_ID },
    });
    if (!registration) return;
    await tx
      .insert(oauthClient)
      // `resolve()` takes the rest from the registration
      .values({
        clientId,
        clientDiscoveryId: GEMINI_ID,
        name: registration.name,
        redirectUris: [redirectUri],
      })
      // Keeps `pruneGeminiClients()` away until the consent exists
      .onConflictDoUpdate({
        target: oauthClient.clientId,
        set: { updatedAt: new Date() },
      });
    const links = await tx.query.oauthClientResource.findMany({
      columns: { resourceId: true },
      where: { clientId: GEMINI_ID },
    });
    if (links.length > 0) {
      await tx
        .insert(oauthClientResource)
        .values(links.map(({ resourceId }) => ({ clientId, resourceId })))
        .onConflictDoNothing();
    }
  });
}

/**
 * Deletes the clients that nobody has approved any longer. Each stands for a person's
 * Google account, and only the consents go with the user or the membership. Keeps
 * disabled ones, or connecting again would undo that.
 */
export async function pruneGeminiClients(db: Database): Promise<void> {
  await db
    .delete(oauthClient)
    .where(
      and(
        eq(oauthClient.clientDiscoveryId, GEMINI_ID),
        eq(oauthClient.disabled, false),
        lt(oauthClient.updatedAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
        notExists(
          db
            .select({ id: oauthConsent.id })
            .from(oauthConsent)
            .where(eq(oauthConsent.clientId, oauthClient.clientId)),
        ),
      ),
    );
}
