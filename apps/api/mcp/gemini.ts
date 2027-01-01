/**
 * @file The Gemini app, which has a client ID for each Google account. An operator
 * registers Gemini once, and the server recognizes the IDs by their format.
 * See docs/adr/0031-mcp-server.md.
 */

import type { McpOptions } from "@better-auth/mcp";
import {
  oauthClient,
  oauthClientResource,
  oauthConsent,
  type Database,
} from "@repo/db";
import { APIError } from "better-auth/api";
import { and, eq, lt, ne, notExists } from "drizzle-orm";

import type { ApiErrorCode } from "../lib/error-codes";

type Extension = NonNullable<McpOptions["extensions"]>[number];
type ClientDiscovery = Exclude<
  NonNullable<Extension["clientDiscovery"]>,
  unknown[]
>;

/**
 * The client ID of the operator's registration, and the `clientDiscoveryId` of the
 * clients saved under it. It has no redirect URI, so nobody can connect with it.
 */
export const GEMINI_REGISTRATION_ID = "gemini";

/**
 * As observed in December 2026, because Google does not document it. Exact, because
 * the host also serves other products, and the last segment goes into the redirect URI.
 * If it changes, accept both: the provider also matches the IDs of saved clients.
 */
const GEMINI_CLIENT_ID_PATTERN =
  /^https:\/\/accountlinking\.google\.com\/clientidmetadata\/user_bound_provider\/(user_bound_custom-mcp-[0-9a-f]{24})$/;

export const isGeminiClientId = (clientId: string) =>
  GEMINI_CLIENT_ID_PATTERN.test(clientId);

/** Google's document lists others too, which Gemini was not seen to use. */
function getRedirectUri(clientId: string): string | undefined {
  const lastSegment = GEMINI_CLIENT_ID_PATTERN.exec(clientId)?.[1];
  return (
    lastSegment &&
    `https://oauth-redirect.googleusercontent.com/r/${lastSegment}`
  );
}

/**
 * Tells the provider who a Gemini ID belongs to. It only reads: the provider asks on
 * anonymous requests too, so a client is saved by `saveGeminiClient()` instead.
 */
export const geminiDiscovery: ClientDiscovery = {
  id: GEMINI_REGISTRATION_ID,
  matches: isGeminiClientId,
  async resolve(ctx, clientId, saved) {
    const redirectUri = getRedirectUri(clientId);
    const registration = await ctx.context.adapter.findOne<
      NonNullable<typeof saved>
    >({
      model: "oauthClient",
      where: [{ field: "clientId", value: GEMINI_REGISTRATION_ID }],
    });
    if (!registration || !redirectUri) return null;
    return {
      // With the registration's own ID until the client is saved, because the provider
      // looks up by it which resources the client may ask tokens for
      ...registration,
      ...(saved && { clientId }),
      redirectUris: [redirectUri],
      // An operator can disable Gemini, or a single account's
      disabled: Boolean(registration.disabled || saved?.disabled),
    };
  },
};

/**
 * Google accounts that one user can have connected at a time. Approvals at the same
 * moment can exceed it, which only adds a few rows.
 */
export const MAX_GEMINI_ACCOUNTS = 10;

/**
 * Saves the client that a user is approving, which the consent and tokens refer to.
 * Call it only once the provider has verified the signature of the request, which shows
 * that it accepted the client. An operator can have turned it off since.
 */
export async function saveGeminiClient(
  db: Database,
  { clientId, userId }: { clientId: string; userId: string },
): Promise<void> {
  const redirectUri = getRedirectUri(clientId);
  if (!redirectUri) return;
  await db.transaction(async (tx) => {
    const saved = await tx.query.oauthClient.findFirst({
      columns: { clientDiscoveryId: true, disabled: true },
      where: { clientId },
    });
    // An operator registered this very ID, which works without Gemini's registration
    if (saved && saved.clientDiscoveryId !== GEMINI_REGISTRATION_ID) return;

    // Locked, so that `registerGemini()` waits and then links this client to a new
    // origin too. Approvals do not wait for each other.
    const [registration] = await tx
      .select()
      .from(oauthClient)
      .where(eq(oauthClient.clientId, GEMINI_REGISTRATION_ID))
      .for("share");
    if (!registration || registration.disabled || saved?.disabled) {
      throw new APIError("FORBIDDEN", {
        code: "OAUTH_CLIENT_DISABLED" satisfies ApiErrorCode,
        message: "This app can no longer connect",
      });
    }

    // The server cannot tell whether Google issued an ID, so a script could go on
    // approving made-up ones, each with a new client
    const otherAccounts = await tx
      .selectDistinct({ clientId: oauthConsent.clientId })
      .from(oauthConsent)
      .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
      .where(
        and(
          eq(oauthConsent.userId, userId),
          eq(oauthClient.clientDiscoveryId, GEMINI_REGISTRATION_ID),
          ne(oauthClient.clientId, clientId),
        ),
      );
    if (otherAccounts.length >= MAX_GEMINI_ACCOUNTS) {
      throw new APIError("FORBIDDEN", {
        code: "TOO_MANY_GEMINI_ACCOUNTS" satisfies ApiErrorCode,
        message:
          "You’ve connected Gemini from too many Google accounts. Disconnect one first.",
      });
    }

    const { id, createdAt, ...settings } = registration;
    const client = {
      ...settings,
      clientId,
      clientDiscoveryId: GEMINI_REGISTRATION_ID,
      redirectUris: [redirectUri],
      // Keeps `pruneGeminiClients()` away until the consent exists
      updatedAt: new Date(),
    };
    await tx
      .insert(oauthClient)
      .values(client)
      .onConflictDoUpdate({
        target: oauthClient.clientId,
        set: client,
        // An operator can have disabled or taken over the client since it was read
        setWhere: and(
          eq(oauthClient.clientDiscoveryId, GEMINI_REGISTRATION_ID),
          eq(oauthClient.disabled, false),
        ),
      });
    const links = await tx.query.oauthClientResource.findMany({
      columns: { resourceId: true },
      where: { clientId: GEMINI_REGISTRATION_ID },
    });
    await tx
      .insert(oauthClientResource)
      .values(links.map(({ resourceId }) => ({ clientId, resourceId })))
      .onConflictDoNothing();
  });
}

/**
 * Deletes the clients that nobody is connected through any longer, because each stands
 * for a person's Google account. Keeps disabled ones, or connecting again would undo
 * that.
 */
export async function pruneGeminiClients(db: Database): Promise<void> {
  await db
    .delete(oauthClient)
    .where(
      and(
        eq(oauthClient.clientDiscoveryId, GEMINI_REGISTRATION_ID),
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
