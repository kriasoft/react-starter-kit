/**
 * @file The MCP endpoint. Each request gets a server of its own, within one grant.
 * See docs/recipes/mcp-server.md for adding a tool, and docs/adr/0031-mcp-server.md
 * for the design.
 */

import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import type { Context } from "hono";

import type { HonoEnv } from "../lib/context";
import { logError } from "../lib/middleware";
import { getStripeConfig } from "../lib/stripe";
import { findMcpGrant } from "./grants";
import { getMcpResource, isMcpEnabled, MCP_SCOPES } from "./oauth";
import { registerInvitationCapacity } from "./tools/invitation-capacity";
import type { ToolContext } from "./tools/tool";

function createServer(appName: string, context: ToolContext): McpServer {
  const server = new McpServer(
    {
      name: appName, // Clients may show it
      version: "1.0.0",
      description: `Answers questions about one of the user's workspaces in ${appName}`,
    },
    {
      // Only a deployment changes the tools. Without notifications to send, the SDK
      // ends a subscription at once instead of holding a connection open.
      capabilities: { tools: { listChanged: false } },
      // Otherwise clients may fetch the list again for every use
      cacheHints: { "tools/list": { ttlMs: 5 * 60 * 1000 } },
    },
  );
  registerInvitationCapacity(server, context);
  return server;
}

/** Answers requests to `/mcp`. */
export async function handleMcpRequest(c: Context<HonoEnv>): Promise<Response> {
  const { env } = c;
  if (!isMcpEnabled(env)) return c.notFound();

  // Browsers send it, assistants do not. Pages of other origins get no access, not
  // even with a token, which also stops DNS rebinding.
  const origin = c.req.header("Origin");
  if (origin !== undefined && origin !== env.APP_ORIGIN) {
    return c.json({ error: "Forbidden origin" }, 403);
  }

  const db = c.get("db");
  const resource = getMcpResource(env.APP_ORIGIN);
  const onError = (error: Error) => logError(c, "MCP error", error);

  const handler = requireMcpAuth(
    c.get("auth"),
    async (request, claims) => {
      const grant = await findMcpGrant(db, claims);
      if (!grant) return refuseEndedGrant(resource);

      const server = createMcpHandler(
        () =>
          createServer(env.APP_NAME, {
            db,
            grant,
            enforcePlanLimits: getStripeConfig(env) !== undefined,
            onError,
          }),
        { onerror: onError },
      );
      return server.fetch(request, {
        // For `scopeChallenge`
        authInfo: {
          token: "", // Verified, and no tool needs it
          clientId: String(claims.azp),
          scopes: String(claims.scope ?? "").split(" "),
          expiresAt: claims.exp,
          resource: new URL(resource),
        },
      });
    },
    { resource, challengeScopes: MCP_SCOPES },
  );

  // Under the public URL, which DPoP proofs are bound to. Behind a proxy, such as
  // Vite's, the request has another.
  const response = await handler(new Request(resource, c.req.raw));
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store");
  return new Response(response.body, { status: response.status, headers });
}

/**
 * The answer to a token that is genuine, but whose grant is gone: the user has
 * disconnected the client or is no longer a member, or an operator has disabled the
 * client. A client that gets it asks for a new token, and then the user.
 */
function refuseEndedGrant(resource: string): Response {
  const { origin, pathname } = new URL(resource);
  const message = "This connection has ended";
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32000, message }, id: null },
    {
      status: 401,
      headers: {
        "WWW-Authenticate": `Bearer error="invalid_token", error_description="${message}", resource_metadata="${origin}/.well-known/oauth-protected-resource${pathname}", scope="${MCP_SCOPES.join(" ")}"`,
      },
    },
  );
}
