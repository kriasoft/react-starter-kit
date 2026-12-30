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

The database needs the `oauth_*` and `jwks` tables, which are part of the kit's migrations.

The server is then at `<APP_ORIGIN>/mcp`. Add a Cloudflare [rate limiting rule](../security/checklist.md#edge-controls) for that path, which has [no limit of its own](#limitations).

## 2. Register a client

Clients cannot register themselves. You add each one, with every address it may send the user back to:

```bash
bun mcp:client --name "Example assistant" --redirect-uri http://127.0.0.1:8090/callback
```

```text
Client ID:  29e8ddf2-f851-4673-91f9-f4e5707edf74
MCP server: http://localhost:5173/mcp
```

Users see the name when they connect. Redirect URIs are either all `http://` on the user's computer (`127.0.0.1`, `[::1]` or `localhost`), or all `https://` on another host. There is no client secret: clients use PKCE instead.

### Deployed environments

For a deployed environment, the command reads `DATABASE_URL` from `.env.staging.local` or `.env.production.local`, and writes to that database:

```bash
bun mcp:client --name "Example assistant" --redirect-uri https://assistant.example.com/callback \
  --env production --app-origin https://example.com
```

A client gets tokens only for the origin it was registered for. After a change of `APP_ORIGIN`, register it again, or it fails with `invalid_target`. Users then have to connect again, to the new address.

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

These steps are for a deployment with a public HTTPS address.

1. Register `https://chatgpt.com/oauth/client.json` with the command above and your own origin.
2. In ChatGPT, open [Plugins](https://chatgpt.com/plugins), select the plus button, then **Add custom MCP server**, and enter `https://example.com/mcp` with your own origin. For authentication, use OAuth with a metadata document (CIMD), not dynamic registration (DCR). Then review the risk warning, and create and install the plugin as in [OpenAI's guide](https://developers.openai.com/plugins/deploy/connect-chatgpt).
3. If it shows another metadata URL, such as `https://chatgpt.com/oauth/<id>/client.json`, register that one too.

> [!NOTE]
> **Not tested with ChatGPT itself**
>
> The flow was tested with a script that uses ChatGPT's published document. If ChatGPT does not ask for `offline_access`, users may have to approve again every hour.

## 3. Try it

`apps/api/scripts/mcp-example-client.ts` is a client without a model, built on the official SDK. With `bun dev` running, pass it the ID of a client that you registered with `--redirect-uri http://127.0.0.1:8090/callback`:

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

## What the client gets

| Situation | Response |
| --- | --- |
| No token, or one that is invalid, expired or for another server | 401, with the address of the metadata |
| The user has disconnected the client or left the organization, or you have disabled the client | 401 with `invalid_token` |
| The token lacks the tool's scope | 403 with `insufficient_scope` and the scope to ask for |
| The user's role may not invite, their address is not verified, or there is no room | A normal result with `canInvite: false` and the reason |
| Invalid input, or an unexpected failure | A result with `isError: true` |
| A web page of another origin | 403 |

`places` is `null` for members, who do not see pending invitations in the app either. Expired and canceled invitations hold no place, and an organization over its limit has 0 free. Without billing, the limit is 100 members. The app then still sends invitations beyond it, but nobody can accept one while the organization has 100 members.

## How access ends

| Who | How | Takes effect |
| --- | --- | --- |
| User | **Settings → Account → Connected apps** | At once |
| User, or an admin | The user leaves, or is removed from the organization | At once. Joining again does not bring it back |
| Client | `/api/auth/oauth2/revoke` with its refresh token | Within an hour, when the access token expires |
| Nobody | The client does not connect for 30 days | The refresh token expires |
| You | `update oauth_client set disabled = true where client_id = '…';` | At once, for all its users |

Signing out of the browser does not disconnect an assistant.

Private signing keys are encrypted with `BETTER_AUTH_SECRET`. After changing it, run `delete from jwks;`, or no client can get a token: `/api/auth/oauth2/token` answers 500, and the log says `Failed to decrypt private key`. The API makes a new key when it needs one, and clients refresh their tokens by themselves. A client that tries between the two steps can lose its refresh token to the failed request, and its user then has to connect again. To avoid that, [turn MCP off](#remove-it) first, and on again afterwards.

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
2. For a new kind of access, add a scope to `MCP_SCOPES` in `mcp/oauth.ts`, and say what it allows in `SCOPE_LABELS` in `apps/app/routes/(setup)/oauth.consent.tsx`. Clients that are registered already need it in `oauth_client.scopes`, and their users have to connect again.
3. Return an expected “no” as a normal result, and names that people chose as data, in quotes.
4. Limit the input, and leave out personal data that the answer does not need.
5. Test it with the SDK's client, as in `mcp/mcp.test.ts`, also as a user of two organizations.

Annotations such as `readOnlyHint` only inform the client. A tool that changes something also needs a scope of its own, a check of the role in its code, and protection against running twice.

## Limitations

- Assistants that can only register themselves cannot connect, and those with a metadata document only after you have [registered its URL](#clients-with-a-metadata-document). The server metadata announces `client_id_metadata_document_supported`, so other clients try theirs and get `invalid_client`.
- Clients cannot prove themselves with a key (`private_key_jwt`). The command refuses a document that allows nothing else, and one that mixes addresses on the user's computer with others, as that of VS Code does.
- A connection covers one organization. Connecting to a second one adds a connection, and the client keeps the tokens of each apart. A client that lost the answer to a refresh can repeat it for 10 seconds. If it uses an old refresh token after that, or revokes one, a sign of theft, it loses the refresh tokens of all its connections for that user, who then has to connect again.
- Clients that run in a web page of another origin are refused.
- The server metadata announces DPoP, which the kit does not test.
- In development, Vite's proxy passes on the origin of the page, so the check of other origins does nothing there.
- The kit does not limit requests to `/mcp` or `/api/auth/oauth2/*` ([ADR-0029](../adr/0029-client-rate-limits.md)). In a Cloudflare rule against floods, leave room for hosted assistants, which send the requests of all their users from a few addresses.

## Remove it

To turn it off, remove `MCP_ENABLED`. All of its endpoints answer 404 at once, and users can still disconnect apps in their settings. Connections that they keep work again if you turn it back on, until the refresh tokens expire. To prevent that, run `delete from oauth_client;`.

To take the code out:

1. Delete these files:
   - in `apps/api`: the folder `mcp`, `routers/mcp.ts`, `scripts/create-mcp-client.ts` and `scripts/mcp-example-client.ts`
   - in `apps/app`: `routes/(setup)/oauth.consent.tsx`, `lib/queries/mcp.ts` and `components/oauth-consent.test.tsx`
   - `packages/db/schema/oauth.ts`, with its export in `schema/index.ts` and its prefixes in `schema/id.ts`
2. Remove what no error points to, or what the next steps need gone: `MCP_ENABLED` from `apps/api/lib/env.ts`, `/token` from `disabledPaths` in `lib/auth.ts`, `ConnectedAppsCard` from the app, the hint for `/oauth/consent` in `apps/app/components/auth/auth-form.tsx`, `/mcp`, the two `/.well-known/` routes and `oauth` in `apps/site/worker.ts`, the same routes in `apps/app/vite.config.ts`, `mcp` from the reserved slugs in `packages/shared/organization-slug.ts` and from the two tests in `apps/app/lib/edge-routing.test.ts` that name it, and the MCP answers in `apps/app/components/test-app.tsx`.
3. Remove the `mcp:*` scripts from both `package.json` files, and `@better-auth/mcp`, `@modelcontextprotocol/server` and `@modelcontextprotocol/client` from the API's. Run `bun install`.
4. Run `bun app:build`, which updates `routeTree.gen.ts`, and `bun db:generate`, which writes a migration that drops the tables.
5. Run `bun typecheck`, `bun lint` and `bun run test --run`, and remove what they report. Then remove what is left in comments and docs: `git grep -i mcp` finds most of it, and `bun docs:check` the links to pages you deleted.
