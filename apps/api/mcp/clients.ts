/** @file Registering the applications that may connect. */

import {
  oauthClient,
  oauthClientResource,
  oauthResource,
  type Database,
} from "@repo/db";

import { getMcpResource, MCP_SCOPES } from "./oauth";

const LOOPBACK_HOSTS = ["127.0.0.1", "[::1]", "localhost"];

/**
 * Registers a client and returns its ID. It gets no secret: assistants run on users'
 * devices, or redirect back to a site, and prove themselves with PKCE.
 *
 * Not with the provider's `adminCreateOAuthClient`, which needs a signed-in user and
 * deletes the client along with them.
 */
export async function createMcpClient(
  db: Database,
  appOrigin: string,
  { name, redirectUris }: { name: string; redirectUris: string[] },
): Promise<string> {
  const urls = redirectUris.map((uri) => new URL(uri));
  const isNative = urls.every(({ hostname }) =>
    LOOPBACK_HOSTS.includes(hostname),
  );
  if (!isNative && urls.some(({ protocol }) => protocol !== "https:")) {
    throw new Error(
      "Redirect URIs must all be on this computer, or all start with https://",
    );
  }

  const clientId = crypto.randomUUID();
  const resource = getMcpResource(appOrigin);
  await db.transaction(async (tx) => {
    // The plugin adds it too, on the first request
    await tx
      .insert(oauthResource)
      .values({ identifier: resource, name: resource })
      .onConflictDoNothing({ target: oauthResource.identifier });
    await tx.insert(oauthClient).values({
      clientId,
      name,
      redirectUris,
      // Native clients may listen on any port, which the provider then ignores
      applicationType: isNative ? "native" : "web",
      tokenEndpointAuthMethod: "none",
      requirePKCE: true,
      grantTypes: ["authorization_code", "refresh_token"],
      responseTypes: ["code"],
      scopes: [...MCP_SCOPES, "offline_access"],
    });
    // Without the link, the provider issues the client no tokens for the resource
    await tx
      .insert(oauthClientResource)
      .values({ clientId, resourceId: resource });
  });
  return clientId;
}
