# Connect AI Assistants with MCP

The API has a remote [MCP](https://modelcontextprotocol.io) server, which is off by default. Once it is on, a user can connect an assistant to one of their workspaces (organizations in the code), and ask it “Can I invite three more people?”. This page shows how to turn it on, connect a client, and add a tool of your own. For the reasons behind it, see [ADR-0031](../adr/0031-mcp-server.md).

| Tool | Scope | Answers |
| --- | --- | --- |
| `get_invitation_capacity` | `invitations:read` | Whether the user may invite a number of people now, by their role, verified address and [plan](../billing/plans.md) |

## 1. Turn it on

Locally, add this to `.env.local` and restart `bun dev`:

```bash
MCP_ENABLED=true
```

Deployed to Cloudflare, add `"MCP_ENABLED": "true"` to the `vars` of each environment in `apps/api/wrangler.jsonc`. For a [container](../deployment/container.md), set `MCP_ENABLED=true` in its environment, and send it these paths of `APP_ORIGIN` besides `/api`, as the site worker does:

- `/mcp`
- `/.well-known/oauth-protected-resource/mcp`
- `/.well-known/oauth-authorization-server/api/auth`

A deployed database needs the `oauth_*` and `jwks` tables, so [migrate it](../deployment/production-database.md#running-migrations) first if they are missing.

After a restart or deploy, the server is at `<APP_ORIGIN>/mcp`. To check, run `curl -i -X POST <APP_ORIGIN>/mcp`: it answers 401 when MCP is on, and 404 when it is off. For a deployment, add a Cloudflare [rate limiting rule](../security/checklist.md#edge-controls) for that path, which has [no limit of its own](#limitations).

## 2. Register a client

Clients cannot register themselves. You add each one, with every address it may send the user back to (repeat `--redirect-uri`):

```bash
bun mcp:client --name "Example assistant" --redirect-uri http://127.0.0.1:8090/callback
```

```text
Client ID:  29e8ddf2-f851-4673-91f9-f4e5707edf74
MCP server: http://localhost:5173/mcp
```

Users see the name when they connect. Each redirect URI is either `http://` on the user's computer (`127.0.0.1`, `[::1]` or `localhost`), where the client may use any port, or `https://` on another host. There is no client secret: clients use PKCE instead.

## 3. Try it

`apps/api/scripts/mcp-example-client.ts` is a client without a model, built on the official SDK. With `bun dev` running, pass it the client ID from step 2:

```bash
bun mcp:example --client-id <client-id> --count 3
```

Open the link that it prints, sign in, choose a workspace and select **Connect**. The script then lists the tools and calls one:

```json
{
  "content": [
    {
      "type": "text",
      "text": "Yes, for 3 more. Of 100 places in the workspace \"Acme\", 99 are free: members hold 1 and pending invitations 0. This can change at any time, and nothing is reserved."
    }
  ],
  "structuredContent": {
    "organizationName": "Acme",
    "requestedCount": 3,
    "canInvite": true,
    "permission": "allowed",
    "places": {
      "limit": 100,
      "members": 1,
      "pendingInvitations": 0,
      "available": 99
    }
  }
}
```

A client of your own needs `refresh_token` in the `grant_types` of its metadata, as in the script. Without it, the SDK does not ask to stay connected, and the user has to approve again every hour.

## Connect to a deployment

For a deployed environment, `bun mcp:client` reads `DATABASE_URL` from `.env.staging.local` or `.env.production.local`, and writes to that database:

```bash
bun mcp:client --name "Example assistant" --redirect-uri https://assistant.example.com/callback \
  --env production --app-origin https://example.com
```

A client gets tokens only for the origin it was registered for. After a change of `APP_ORIGIN`, register it again, or it fails with `invalid_target`. Unless it has a metadata document, it gets a new ID, which you have to enter in the assistant. Users then have to connect again, to the new address.

### Clients with a metadata document

Some assistants publish a document that describes them, and use its URL as their client ID ([CIMD](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration#client-id-metadata-documents)). Register the URL instead of a name and addresses:

```bash
bun mcp:client --metadata-url https://chatgpt.com/oauth/client.json \
  --env production --app-origin https://example.com
```

```text
Client ID:  https://chatgpt.com/oauth/client.json
Name:       ChatGPT
Returns to: https://chatgpt.com/connector_platform_oauth_redirect
MCP server: https://example.com/mcp
```

Register only URLs of a site you trust, and check the name and addresses it prints: users see that name, and are sent back to one of those addresses. The client is saved by then, so if something looks wrong, [disable it](#how-access-ends).

The command reads the document once, on your computer, and the server never does. When a client changes its document, run the same command again, or an address that is not registered fails with `invalid_redirect`. Running it again updates the name and the addresses, keeps everyone connected, and leaves a disabled client disabled.

### Connect ChatGPT

1. Register `https://chatgpt.com/oauth/client.json` as above, with your own origin.
2. In ChatGPT, add a custom MCP server as in [OpenAI's guide](https://developers.openai.com/plugins/deploy/connect-chatgpt), with the address `https://example.com/mcp`, again with your own origin. For authentication, use OAuth with a metadata document (CIMD), not dynamic registration (DCR).
3. Before you save it, add `offline_access` to the base scopes in the advanced OAuth settings. Without it, the user has to approve again every hour. If you missed this, add the server again.
4. If ChatGPT shows another metadata URL, such as `https://chatgpt.com/oauth/<id>/client.json`, register that one too.

### Connect Claude

1. Register `https://claude.ai/oauth/mcp-oauth-client-metadata` as above, with your own origin. For Claude Code, register `https://claude.ai/oauth/claude-code-client-metadata`.
2. In Claude, add a custom connector as in [Anthropic's guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), with the address `https://example.com/mcp`, again with your own origin. For sign-in, use OAuth with Claude's own client (CIMD).

> [!NOTE]
> **Connecting Claude is not tested**
>
> Only registering it is. According to [its documentation](https://claude.com/docs/connectors/building/authentication), Claude asks for `offline_access` by itself.

### Connect Gemini

The Gemini app uses a different client ID for each Google account, so you register Gemini once, and not by URL:

```bash
bun mcp:client --gemini --env production --app-origin https://example.com
```

```text
Client ID:  gemini
MCP server: https://example.com/mcp
```

Each user then connects it themselves:

1. On a computer, open [gemini.google.com](https://gemini.google.com), then **Settings → Connected Apps**.
2. Under **Custom apps**, enter `https://example.com/mcp`, with your own origin. Leave the credentials under **Advanced features** empty.
3. Select **Next**, sign in to your app, choose a workspace and select **Connect**.

[Google limits custom apps](https://support.google.com/gemini/answer/17209137) to people who are 18 or over and in the US, with a personal Google Account and **History** on, and offers them only in English. Work and school accounts cannot use them. Once connected, the app also works in the Gemini mobile app.

> [!NOTE]
> **Connecting without your own registration is tested only with a stand-in**
>
> The real Gemini has connected and called a tool after its one ID was registered with `--metadata-url`. With `--gemini`, the kit's tests send what Gemini sent then. Whether the real one connects this way, and stays connected for more than two hours, is not tested. The second depends on [how it refreshes](#limitations).

Google does not document these IDs. If it changes their format, users get `invalid_client` until you update `apps/api/mcp/gemini.ts` ([ADR-0031](../adr/0031-mcp-server.md)).

A user can connect Gemini from about 10 Google accounts at a time. An account whose URL you register with `--metadata-url`, before or after it connects, is a client of its own, which `gemini` does not control. One that has connected before keeps the `scopes` of its last approval, so check them.

## What the client gets

| Situation | Response |
| --- | --- |
| No token, or one that is invalid, expired or for another server | 401, with the address of the metadata |
| The user has disconnected the client or left the organization, or you have disabled the client | 401 with `invalid_token` |
| The token lacks the tool's scope | 403 with `insufficient_scope` and the scope to ask for |
| The user's role may not invite, their address is not verified, or there is no room | A normal result with `canInvite: false` and the reason |
| Invalid input to a tool, or a failure in it | A result with `isError: true` |
| A web page of another origin | 403 |

`places` is `null` for members, who do not see pending invitations in the app either. Expired and canceled invitations hold no place, and an organization over its limit has 0 free. Without billing, the limit is [100 members](../billing/plans.md#member-limit).

## How access ends

| Who | How | Takes effect |
| --- | --- | --- |
| User | **Settings → Account → Connected apps** | At once |
| User, or an admin | The user leaves, or is removed from the organization | At once. Joining again does not bring it back |
| Client | `/api/auth/oauth2/revoke` with its refresh token | Within an hour, when the access token expires |
| Nobody | The client does not connect for 30 days | The refresh token expires |
| You | `update oauth_client set disabled = true where client_id = '…';` | At once, for all its users. With `gemini`, for every Google account that you have not registered by its URL, and with the URL of one account, for that one, if it has a row |

Signing out of the browser does not disconnect an assistant.

## After changing `BETTER_AUTH_SECRET`

The keys that sign access tokens are encrypted with this secret. After changing it, run `delete from jwks;`, or no client can get a token: `/api/auth/oauth2/token` answers 500, and the log says `Failed to decrypt private key`. The API then makes a new key, and clients refresh their tokens by themselves.

A client that refreshes between the two steps can lose its connection. To avoid that, [turn MCP off](#remove-it) first, and on again afterwards.

## Add a tool

Make a tool for a question or task that users have, not for each procedure. Give it a file of its own, such as `apps/api/mcp/tools/member-count.ts`:

```ts
import { requireScopes, type McpServer } from "@modelcontextprotocol/server";
import { member } from "@repo/db";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { MEMBERS_READ_SCOPE } from "../oauth";
import { hideErrors, type ToolContext } from "./tool";

export function registerMemberCount(server: McpServer, context: ToolContext) {
  const { db, grant } = context;
  server.registerTool(
    "get_member_count",
    {
      title: "Count members",
      description:
        "Count the people in the workspace the user connected. Use it for questions such as “How big is my team?”.",
      inputSchema: z.strictObject({}),
      outputSchema: z.strictObject({ members: z.int() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      scopeChallenge: requireScopes(MEMBERS_READ_SCOPE),
    },
    hideErrors(context, async () => {
      const members = await db.$count(
        member,
        eq(member.organizationId, grant.organizationId),
      );
      return {
        structuredContent: { members },
        content: [{ type: "text", text: `${members} members.` }],
      };
    }),
  );
}
```

Then call it in `createServer()` in `mcp/endpoint.ts`.

1. Take the organization and the role from `grant`, never from the input. Check the role as the app does, with a function that both use.
2. A new kind of access needs a scope. For this example, export `MEMBERS_READ_SCOPE = "members:read"` from `mcp/oauth.ts`, add it to `MCP_SCOPES`, and say what it allows in `SCOPE_LABELS` in `apps/app/routes/(setup)/oauth.consent.tsx`. Run `bun i18n:extract` for the new text. Clients that are registered already need it too, and their users have to connect again: `update oauth_client set scopes = array_append(scopes, 'members:read') where client_id = '…';`. For Gemini, that is `gemini`.
3. Return an expected “no” as a normal result, and names that people chose as data, in quotes.
4. Limit the input, and leave out personal data that the answer does not need.
5. Test it with the SDK's client, as in `mcp/mcp.test.ts`, also as a user of two organizations. Its existing tests list every tool and scope, so add yours there.

Annotations such as `readOnlyHint` only inform the client. A tool that changes something also needs a scope of its own, a check of the role in its code, and protection against running twice.

## Limitations

- Assistants that can only register themselves cannot connect. Those with a metadata document try their URL, because the server announces `client_id_metadata_document_supported`, and get `invalid_client` until you have [registered it](#clients-with-a-metadata-document). Only Gemini, which has a URL for each user, is [registered as a whole](#connect-gemini).
- Clients cannot prove themselves with a key (`private_key_jwt`), so the command refuses the document of one that needs to.
- A connection covers one organization. Connecting the same client to a second one adds a connection and keeps the first. Whether it can use both is up to the client.
- A client that lost the answer to a refresh can repeat it for 10 seconds. Using a replaced refresh token after that, or revoking one, counts as theft: the client loses its refresh tokens for all of that user's organizations, and the user has to connect again.
- Each refresh replaces the refresh token. [Google's guide](https://developers.google.com/connected-apps/mcp/oauth) asks servers to return the same one instead, which the provider cannot do. If Gemini ignores the new one, its second refresh, about two hours after connecting, counts as theft, and the user has to connect again.
- The server metadata announces DPoP, which the kit does not test.
- In development, Vite's proxy passes on the origin of the page, so the check of other origins does nothing there.
- The kit does not limit requests to `/mcp` or `/api/auth/oauth2/*` ([ADR-0029](../adr/0029-client-rate-limits.md)). In a Cloudflare rule against floods, leave room for hosted assistants, which send the requests of all their users from a few addresses.

## Remove it

To turn it off, remove `MCP_ENABLED`, and restart or deploy the API. All MCP endpoints then answer 404, and users can still disconnect apps in their settings. Connections that they keep work again if you turn it back on, until the refresh tokens expire. To prevent that, run `delete from oauth_client;`.

To take the code out:

1. Delete these files:
   - in `apps/api`: the folder `mcp`, `routers/mcp.ts`, `scripts/register-mcp-client.ts` and `scripts/mcp-example-client.ts`
   - in `apps/app`: `routes/(setup)/oauth.consent.tsx`, `lib/queries/mcp.ts` and `components/oauth-consent.test.tsx`
   - `packages/db/schema/oauth.ts`, with its export in `schema/index.ts` and its prefixes in `schema/id.ts`
2. Remove what no error points to, or what the next steps need gone:
   - in `apps/api`: `MCP_ENABLED` from `lib/env.ts`, and `/token` from `disabledPaths` in `lib/auth.ts`
   - in `apps/app`: `ConnectedAppsCard`, the hint for `/oauth/consent` in `components/auth/auth-form.tsx`, the MCP routes in `vite.config.ts`, `mcp` from the two tests in `lib/edge-routing.test.ts` that name it, and the MCP answers in `components/test-app.tsx`, with `connections` and `consentAnswer`
   - in `apps/site/worker.ts`: `/mcp`, the two `/.well-known/` routes and `oauth`
   - in `packages/shared/organization-slug.ts`: the reserved slug `mcp`
3. Remove the `mcp:*` scripts from both `package.json` files, and `@better-auth/mcp`, `@modelcontextprotocol/server` and `@modelcontextprotocol/client` from the API's. Run `bun install`.
4. Run, in this order: `bun i18n:extract`, which removes the text of the deleted pages, `bun app:build`, which updates `routeTree.gen.ts`, and `bun db:generate`, which writes a migration that drops the tables.
5. Run `bun typecheck`, `bun lint` and `bun run test --run`, and remove what they report. Then remove what is left in comments and docs: `git grep -i mcp` finds most of it, and `bun docs:check` the links to pages you deleted.
