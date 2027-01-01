/**
 * @file The authorization server for MCP clients: consent for one organization, and
 * the tokens. See docs/adr/0031-mcp-server.md.
 */

import { getCurrentAuthEndpointContext } from "@better-auth/core/context";
import { mcp } from "@better-auth/mcp";
import { oauthRefreshToken, type Database } from "@repo/db";
import type { BetterAuthPlugin } from "better-auth";
import { APIError } from "better-auth/api";
// Only the client entry exports the codes.
import { ORGANIZATION_ERROR_CODES } from "better-auth/client/plugins";
import { jwt } from "better-auth/plugins";
import { inArray, lt } from "drizzle-orm";

import type { Env } from "../lib/env";
import type { ApiErrorCode } from "../lib/error-codes";
import {
  geminiDiscovery,
  isGeminiClientId,
  pruneGeminiClients,
  saveGeminiClient,
} from "./gemini";

/** Off unless it is exactly "true": Workers bindings are not parsed. */
export const isMcpEnabled = (env: Pick<Env, "MCP_ENABLED">) =>
  env.MCP_ENABLED === "true";

/** One per kind of access. A tool that needs another kind gets a scope of its own. */
export const INVITATIONS_READ_SCOPE = "invitations:read";
export const MCP_SCOPES = [INVITATIONS_READ_SCOPE];

/** What tokens are issued for. From the configuration, never the `Host` header. */
export const getMcpResource = (appOrigin: string) => `${appOrigin}/mcp`;

/**
 * Leads to the page where a user picks the organization and approves the client.
 *
 * Not the page itself, because the app's router rewrites the queries it parses, and
 * this one is signed. `getConsentPageUrl()` makes it a single parameter.
 */
export const CONSENT_PATH = "/api/oauth/consent";

export const getConsentPageUrl = (query: string) =>
  `/oauth/consent?request=${encodeURIComponent(query)}`;

/** Names the organization that the user picked on the consent page. */
const ORGANIZATION_HEADER = "X-Organization-Id";

/** Access token claim with the consent it was issued under. */
export const CONSENT_CLAIM = "consent_id";

/**
 * The provider also has endpoints for managing clients, which any signed-in user
 * could call, and others that nothing here uses. An allowlist, so that an update
 * cannot add one unnoticed.
 */
const OAUTH_PATHS = new Set([
  "/oauth2/authorize",
  "/oauth2/consent",
  "/oauth2/public-client",
  "/oauth2/revoke",
  "/oauth2/token",
]);

/** For `hooks.before`. */
export function refuseUnusedOAuthEndpoint({ path }: { path: string }) {
  // Also those under `/admin/oauth2/`
  if (path.includes("/oauth2/") && !OAUTH_PATHS.has(path)) {
    throw new APIError("NOT_FOUND");
  }
}

/** The OAuth server for MCP clients, or nothing when MCP is off. */
export function mcpPlugins(
  db: Database,
  env: Pick<Env, "MCP_ENABLED" | "APP_ORIGIN">,
): BetterAuthPlugin[] {
  if (!isMcpEnabled(env)) return [];

  return [
    // Signs access tokens. Not for sessions, which stay in cookies: `/token` is
    // disabled in `auth.ts` too.
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      resource: getMcpResource(env.APP_ORIGIN),
      // One page for both: its guard leads through `/login` and back.
      loginPage: CONSENT_PATH,
      consentPage: CONSENT_PATH,
      scopes: [...MCP_SCOPES, "offline_access"],
      grantTypes: ["authorization_code", "refresh_token"],
      // Registered clients have no secret, see `registerMcpClient()`. The provider
      // would leave this out, and clients then take it for unsupported.
      advertisedMetadata: { token_endpoint_auth_methods_supported: ["none"] },
      // Clients then send the URL of their metadata document as their ID. It works
      // once an operator has registered it, see `readClientMetadata()`, or, for the
      // URLs of Gemini's users, has registered Gemini.
      extensions: [
        {
          metadata: () => ({ client_id_metadata_document_supported: true }),
          clientDiscovery: geminiDiscovery,
        },
      ],
      // When the user or an operator ends access, `findMcpGrant()` does so at once.
      // Only losing the refresh token leaves access until this. Some clients refresh
      // five minutes early, so with a very short life they would do it on every use.
      accessTokenExpiresIn: 60 * 60,
      // A client that lost the answer to a refresh can ask again and gets the same
      // tokens, which are stored encrypted for that. Reuse after that is a sign of
      // theft, and deletes all refresh tokens that the client has for the user.
      refreshTokenReuseInterval: 10,
      // Time to sign in with an emailed code before approving
      signedQueryExpiresIn: 30 * 60,
      // Otherwise every request on Workers, which build an instance each, would
      // look up the resource in the database
      resourceSeedScope: "process",
      postLogin: {
        page: CONSENT_PATH,
        shouldRedirect: () => false, // The consent page asks for the organization
        consentReferenceId: ({ user }) => prepareConsent(db, user.id),
      },
      // A code outlives the consent it was issued for, when the user disconnects or
      // leaves before the client exchanges it. Its refresh token would then work
      // again once they reconnect. A consent goes with its membership.
      customAccessTokenClaims: async ({ user, referenceId }) => {
        const ctx = getCurrentAuthEndpointContext();
        // The option does not pass the client
        const clientId: unknown = ctx.body?.client_id;
        const consent =
          user && referenceId && typeof clientId === "string"
            ? await db.query.oauthConsent.findFirst({
                columns: { id: true },
                where: { clientId, userId: user.id, referenceId },
              })
            : undefined;
        if (!consent) {
          throw new APIError("BAD_REQUEST", {
            error: "invalid_grant",
            error_description: "This connection has ended",
          });
        }
        // Here, because it runs once for each token issued
        await ctx.context.runInBackgroundOrAwait(
          pruneRefreshTokens(db).catch((error: unknown) => {
            ctx.context.logger.error("Failed to prune refresh tokens", error);
          }),
        );
        return { [CONSENT_CLAIM]: consent.id };
      },
    }),
  ];
}

/**
 * The membership to grant access to: the user's own in the organization they
 * picked. Never the session's `activeOrganizationId`, which need not be the one
 * they see (ADR-0020).
 *
 * An authorization request names none, so it finds no earlier consent and always
 * leads to the consent page.
 *
 * On approval, it also saves a client of Gemini, which the consent refers to.
 */
async function prepareConsent(
  db: Database,
  userId: string,
): Promise<string | undefined> {
  const ctx = getCurrentAuthEndpointContext();
  const organizationId = ctx.headers?.get(ORGANIZATION_HEADER);
  if (!organizationId) {
    if (ctx.path !== "/oauth2/consent") return undefined;
    throw new APIError("BAD_REQUEST", { message: "Choose a workspace" });
  }
  // Without one, the provider issues tokens of another kind and does not ask
  // `customAccessTokenClaims`. A client could then get a refresh token after the user
  // has disconnected it. MCP requires it. The provider has checked the signature.
  const query = new URLSearchParams(ctx.body?.oauth_query);
  if (!query.has("resource")) {
    throw new APIError("UNPROCESSABLE_ENTITY", {
      code: "INCOMPLETE_OAUTH_REQUEST" satisfies ApiErrorCode,
      message: "This app cannot connect, because its request is incomplete",
    });
  }
  const membership = await db.query.member.findFirst({
    columns: { id: true },
    where: { organizationId, userId },
  });
  if (!membership) {
    throw new APIError("FORBIDDEN", {
      code: ORGANIZATION_ERROR_CODES.YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION
        .code,
      message: "You are not a member of this workspace",
    });
  }
  // On this path, the provider calls this only if the user approves, right before it
  // adds the consent
  const clientId = query.get("client_id") ?? "";
  if (ctx.path === "/oauth2/consent" && isGeminiClientId(clientId)) {
    await saveGeminiClient(db, { clientId, userId });
    await ctx.context.runInBackgroundOrAwait(
      pruneGeminiClients(db).catch((error: unknown) => {
        ctx.context.logger.error("Failed to prune Gemini clients", error);
      }),
    );
  }
  return membership.id;
}

/** Rows one `pruneRefreshTokens` call deletes at most. */
export const REFRESH_TOKEN_PRUNE_BATCH = 100;

/**
 * Deletes up to `REFRESH_TOKEN_PRUNE_BATCH` expired refresh tokens. The provider
 * never does, and each refresh adds one. Rotated ones stay until they expire,
 * because using one again is how theft shows.
 */
async function pruneRefreshTokens(db: Database): Promise<void> {
  const expired = db
    .select({ id: oauthRefreshToken.id })
    .from(oauthRefreshToken)
    .where(lt(oauthRefreshToken.expiresAt, new Date()))
    .limit(REFRESH_TOKEN_PRUNE_BATCH);
  await db
    .delete(oauthRefreshToken)
    .where(inArray(oauthRefreshToken.id, expired));
}
