/** @file Registering the applications that may connect. */

import {
  oauthClient,
  oauthClientResource,
  oauthResource,
  type Database,
} from "@repo/db";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { GEMINI_REGISTRATION_ID } from "./gemini";
import { getMcpResource, MCP_SCOPES } from "./oauth";

const LOOPBACK_HOSTS = ["127.0.0.1", "[::1]", "localhost"];

interface McpClient {
  /** The URL of its metadata document, if it has one. */
  clientId?: string;
  name: string;
  redirectUris: string[];
}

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
    headers: { accept: "application/json" },
    redirect: "manual", // The document must be at the URL that is the client's ID
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status !== 200) {
    throw new Error(`The metadata URL answered ${response.status}, not 200`);
  }
  const document = z
    .object({
      client_id: z.literal(url),
      // The operator checks both as printed, so nothing in them may hide or look alike:
      // no control characters, and only ASCII in addresses
      client_name: z
        .string()
        .trim()
        .regex(/^\P{C}+$/u),
      redirect_uris: z.array(z.string().regex(/^[!-~]+$/)).min(1),
      // Both default to what the server needs, and may list more than it supports
      grant_types: z
        .array(z.string())
        .refine(
          (types) => types.includes("authorization_code"),
          'Must include "authorization_code"',
        )
        .optional(),
      response_types: z
        .array(z.string())
        .refine((types) => types.includes("code"), 'Must include "code"')
        .optional(),
      token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
      // Counts only without the list
      token_endpoint_auth_method: z.string().default("none"),
    })
    .parse(await response.json());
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
 * Registers a client and returns its ID. It gets no secret, only PKCE: many assistants
 * run on users' devices, which cannot keep one. A client that is registered already, by
 * its metadata document, is updated and stays disabled if it was.
 *
 * Not with the provider's `adminCreateOAuthClient`, which needs a signed-in user and
 * deletes the client along with them.
 */
export async function registerMcpClient(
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
  if (
    urls.some((url) => url.protocol !== (isLoopback(url) ? "http:" : "https:"))
  ) {
    throw new Error(
      "Redirect URIs must be http:// on this computer, or https:// on another host",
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
      // Native clients may listen on any port of the user's computer. The provider
      // still compares their other redirect URIs exactly.
      applicationType: urls.some(isLoopback) ? "native" : "web",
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
      // The rest is the operator's, such as `disabled`. A client that a user of Gemini
      // saved becomes the operator's own.
      .onConflictDoUpdate({
        target: oauthClient.clientId,
        set: { ...described, clientDiscoveryId: null },
      });
    // Without the link, the provider issues the client no tokens for the resource
    await tx
      .insert(oauthClientResource)
      .values({ clientId, resourceId: resource })
      .onConflictDoNothing();
  });
  return clientId;
}

/**
 * Lets the users of the Gemini app connect, each with a client ID of their own that
 * `geminiDiscovery` recognizes. This one client holds the settings of them all.
 */
export async function registerGemini(
  db: Database,
  appOrigin: string,
): Promise<string> {
  await registerMcpClient(db, appOrigin, {
    clientId: GEMINI_REGISTRATION_ID,
    name: "Gemini",
    redirectUris: [],
  });
  // After a change of the origin, accounts that were connected before need it too
  const saved = await db
    .select({ clientId: oauthClient.clientId })
    .from(oauthClient)
    .where(eq(oauthClient.clientDiscoveryId, GEMINI_REGISTRATION_ID));
  const resourceId = getMcpResource(appOrigin);
  const links = saved.map(({ clientId }) => ({ clientId, resourceId }));
  // PostgreSQL limits the parameters of a query
  for (let i = 0; i < links.length; i += 1000) {
    await db
      .insert(oauthClientResource)
      .values(links.slice(i, i + 1000))
      .onConflictDoNothing();
  }
  return GEMINI_REGISTRATION_ID;
}
