/** @file Registering the applications that may connect. */

import {
  oauthClient,
  oauthClientResource,
  oauthResource,
  type Database,
} from "@repo/db";
import { z } from "zod";

import { getMcpResource, MCP_SCOPES } from "./oauth";

const LOOPBACK_HOSTS = ["127.0.0.1", "[::1]", "localhost"];

interface McpClient {
  /** The URL of its metadata document, if it has one. */
  clientId?: string;
  name: string;
  redirectUris: string[];
}

/** The limit that the draft standard recommends. */
const MAX_METADATA_BYTES = 5 * 1024;

/**
 * Reads what a client with a metadata document, such as ChatGPT, says about itself.
 *
 * For an operator's command, never for a request: the server would fetch a URL that
 * the client chose (ADR-0031).
 */
export async function readClientMetadata(
  url: string,
): Promise<Required<McpClient>> {
  if (!url.startsWith("https://")) {
    throw new Error("The metadata URL must start with https://");
  }
  const response = await fetch(url, {
    redirect: "manual", // The document must be at the URL that is the client's ID
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status !== 200) {
    throw new Error(`The metadata URL answered ${response.status}, not 200`);
  }
  const body = await response.arrayBuffer();
  if (body.byteLength > MAX_METADATA_BYTES) {
    throw new Error("The metadata document is larger than 5 KB");
  }
  const document = z
    .object({
      client_id: z.literal(url),
      client_name: z.string().trim().min(1),
      redirect_uris: z.array(z.string()).min(1),
      token_endpoint_auth_method: z.string().default("none"),
      // Not in the standard. ChatGPT lists here what else it can use.
      token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
    })
    .parse(JSON.parse(new TextDecoder().decode(body)));
  const methods = document.token_endpoint_auth_methods_supported ?? [
    document.token_endpoint_auth_method,
  ];
  if (!methods.includes("none")) {
    throw new Error("The client cannot connect without a key or secret");
  }
  return {
    clientId: url,
    name: document.client_name,
    redirectUris: document.redirect_uris,
  };
}

/**
 * Registers a client and returns its ID. It gets no secret: assistants run on users'
 * devices, or redirect back to a site, and prove themselves with PKCE. One that is
 * registered already, by its metadata document, is updated and stays disabled if it was.
 *
 * Not with the provider's `adminCreateOAuthClient`, which needs a signed-in user and
 * deletes the client along with them.
 */
export async function createMcpClient(
  db: Database,
  appOrigin: string,
  { clientId = crypto.randomUUID(), name, redirectUris }: McpClient,
): Promise<string> {
  // The provider checks them only when it registers a client itself. The consent page
  // opens them, so a `javascript:` one would run in the app.
  const urls = redirectUris.map((uri) => new URL(uri));
  if (
    redirectUris.some((uri) => uri.includes("#")) ||
    urls.some(({ username, password }) => username || password)
  ) {
    // The provider refuses them when the client connects
    throw new Error("Redirect URIs cannot have a fragment or credentials");
  }
  const isLoopback = ({ hostname }: URL) => LOOPBACK_HOSTS.includes(hostname);
  const isNative = urls.every(
    (url) => url.protocol === "http:" && isLoopback(url),
  );
  const isWeb = urls.every(
    (url) => url.protocol === "https:" && !isLoopback(url),
  );
  if (!isNative && !isWeb) {
    throw new Error(
      "Redirect URIs must all be http:// on this computer, or all https:// on another host",
    );
  }

  const resource = getMcpResource(appOrigin);
  await db.transaction(async (tx) => {
    // The plugin adds it too, on the first request
    await tx
      .insert(oauthResource)
      .values({ identifier: resource, name: resource })
      .onConflictDoNothing({ target: oauthResource.identifier });
    const described = {
      name,
      redirectUris,
      // Native clients may listen on any port, which the provider then ignores
      applicationType: isNative ? "native" : "web",
    };
    await tx
      .insert(oauthClient)
      .values({
        clientId,
        ...described,
        tokenEndpointAuthMethod: "none",
        requirePKCE: true,
        grantTypes: ["authorization_code", "refresh_token"],
        responseTypes: ["code"],
        scopes: [...MCP_SCOPES, "offline_access"],
      })
      // The rest is the operator's, such as `disabled`
      .onConflictDoUpdate({ target: oauthClient.clientId, set: described });
    // Without the link, the provider issues the client no tokens for the resource
    await tx
      .insert(oauthClientResource)
      .values({ clientId, resourceId: resource })
      .onConflictDoNothing();
  });
  return clientId;
}
