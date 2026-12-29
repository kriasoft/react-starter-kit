#!/usr/bin/env bun
/**
 * @file A minimal assistant without a model: connects to the MCP server in the
 * browser, then calls its tool. See docs/recipes/mcp-server.md.
 *
 * Usage: bun mcp:example --client-id <id> [--server <url>] [--count <n>]
 */

import { parseArgs } from "node:util";

import {
  Client,
  StreamableHTTPClientTransport,
  UnauthorizedError,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  type OAuthTokens,
} from "@modelcontextprotocol/client";

const REDIRECT_URI = "http://127.0.0.1:8090/callback";

const { values: args } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    "client-id": { type: "string" },
    server: { type: "string", default: `${process.env.APP_ORIGIN}/mcp` },
    count: { type: "string", default: "3" },
  },
});
const clientId = args["client-id"];
if (!clientId) {
  console.error("Pass --client-id, from bun mcp:client.");
  process.exit(1);
}

// Kept in memory. A real client stores the tokens where only it can read them.
const state = crypto.randomUUID();
let tokens: OAuthTokens | undefined;
let verifier = "";
let discovery: OAuthDiscoveryState | undefined;
const provider: OAuthClientProvider = {
  redirectUrl: REDIRECT_URI,
  // With `refresh_token`, the SDK asks for `offline_access`
  clientMetadata: {
    redirect_uris: [REDIRECT_URI],
    grant_types: ["authorization_code", "refresh_token"],
  },
  clientInformation: () => ({ client_id: clientId }),
  state: () => state,
  tokens: () => tokens,
  saveTokens: (value) => void (tokens = value),
  codeVerifier: () => verifier,
  saveCodeVerifier: (value) => void (verifier = value),
  discoveryState: () => discovery,
  saveDiscoveryState: (value) => void (discovery = value),
  redirectToAuthorization: (url) =>
    console.log(`Open this page to connect:\n${url}\n`),
};

const createTransport = () =>
  new StreamableHTTPClientTransport(new URL(args.server), {
    authProvider: provider,
  });
const client = new Client(
  { name: "example-client", version: "1.0.0" },
  { versionNegotiation: { mode: "auto" } },
);

// Before the link is shown, so that the redirect finds it
const callback = Promise.withResolvers<URLSearchParams>();
const listener = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(new URL(REDIRECT_URI).port),
  fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname !== "/callback" || searchParams.get("state") !== state) {
      return new Response("Not found", { status: 404 });
    }
    callback.resolve(searchParams);
    return new Response("Done. You can close this page.");
  },
});

try {
  try {
    await client.connect(createTransport());
  } catch (error) {
    if (!(error instanceof UnauthorizedError)) throw error;
    const answer = await callback.promise;
    if (answer.has("error")) throw new Error(`Refused: ${answer.get("error")}`);
    await createTransport().finishAuth(answer);
    await client.connect(createTransport());
  }

  const { tools } = await client.listTools();
  console.log("Tools:", tools.map(({ name }) => name).join(", "));
  const result = await client.callTool({
    name: "get_invitation_capacity",
    arguments: { requestedCount: Number(args.count) },
  });
  console.log(JSON.stringify(result, null, 2));
} finally {
  await client.close();
  await listener.stop();
}
