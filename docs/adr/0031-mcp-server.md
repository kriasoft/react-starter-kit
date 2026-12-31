# ADR-0031 An MCP connection belongs to one membership

## Context

An assistant that asks “Can I invite three more people to Acme?” needs a user's permission, for one organization. A session gives neither: it can do all that the user can, in all of their organizations, and its `activeOrganizationId` need not be the one they see ([ADR-0020](./0020-organization-urls.md)). Not every project made from the kit needs such an endpoint.

## Decision

**MCP is a route of the API worker, at `/mcp`, and off unless `MCP_ENABLED` is `true`.** People paste the address into their assistant, so it is short, and `mcp` is a reserved slug ([ADR-0020](./0020-organization-urls.md)). Clients and tokens are bound to the full URL, so changing it disconnects everyone. The endpoint is stateless: each request gets its own MCP server and looks up its own grant.

**Better Auth is the authorization server, with an allowlist of its endpoints.** `@better-auth/mcp` and the official SDK implement the protocols. Some of the provider's endpoints let any signed-in user manage clients, so only those that the kit uses are open (`OAUTH_PATHS`), and an update cannot add one unnoticed.

**The user picks the organization on the consent page, and the grant refers to their `member` row.** The ID of the membership is the `referenceId` of the consent and the refresh tokens, with a foreign key that cascades. Whoever leaves an organization loses the grant with the row, and joining again makes a new one. Each authorization asks for consent, even from a client the user has approved before, because the request cannot say which organization it is for.

**A token limits what a client may ask, and the database decides what it gets.** The scopes come from the token. The consent, the client, the membership and its role are read on each request (`findMcpGrant()`), so disconnecting, leaving and a changed role apply at once. Only the loss of a refresh token leaves access until the access token expires.

**The kit disconnects clients itself.** Better Auth's endpoint deletes the consent but leaves the refresh tokens, which would work again once the user reconnects. `disconnectMcpClient()` deletes both. An access token names its consent, so an older one stays refused, and no token is issued without a consent, because an authorization code can outlive it.

**An operator registers the clients, and the server never fetches anything about them.** Anonymous registration lets anyone fill the table and show a trusted name on the consent page. A client can still identify itself with the URL of its metadata document (CIMD), as ChatGPT does, once an operator has registered that URL: `bun mcp:client --metadata-url` reads the document on the operator's computer and stores the name and the redirect URIs. [CIMD §9.2](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-client-id-metadata-document-03#section-9.2) allows such pre-registration. No request can then make the server connect to an address that a client chose.

**Gemini is registered once, and its client IDs are recognized by their format.** The Gemini app has a client ID for each Google account, also the URL of a metadata document, so nobody could register them all. `bun mcp:client --gemini` adds one client, `gemini`, which holds the settings and is the switch for all of them, except an ID that an operator registers by its URL. An ID counts only if it is exactly `https://accountlinking.google.com/clientidmetadata/user_bound_provider/user_bound_custom-mcp-` and 24 lowercase hex digits. The code derives the redirect URI from it, `https://oauth-redirect.googleusercontent.com/r/` with the same last part, so a code can go only to Google, under that ID. Of the six redirect URIs in Google's document, it is the only one that Gemini was seen to use.

- **Nothing is fetched**, so an ID that Google never issued is accepted too. That gives its sender nothing: the code goes to Google's address for an ID that no account has, and the consent page still shows the host that the user is sent to. The database learns of an ID only when a signed-in member approves it (`saveGeminiClient()`), because consents and tokens refer to a client. Until then, the provider gets it from `geminiDiscovery`, which only reads. A script could go on approving made-up IDs as a signed-in user, so one user can have about 10 connected at a time. Those they disconnect again no longer count and stay for at least a day, as below, so only a rate limit at the edge bounds a script that also disconnects.
- **The name is “Gemini”, not “Google”** as in the document. Users know the app by that name, and “Google” would look like signing in with Google. Google does not say that no other product uses these IDs.
- **A client that nobody is connected through any longer is deleted**, when someone next connects Gemini and at least a day after its own last approval, because its ID stands for a person's Google account. A disabled one stays, or connecting again would undo that.

**Clients get their tokens without a secret or key, and the metadata says so.** PKCE ties a code to the client that asked for it, and the registered redirect URIs decide where the code goes. Some clients, ChatGPT among them, could also sign their requests, but the server would then have to fetch their keys.

**A tool answers one question of a user, with the app's own rules.** It calls the functions that the app's checks use, as `get_invitation_capacity` does with `countPlaces()`, so that the two cannot drift apart. An expected “no” is an ordinary result, not an error.

## Alternatives

- **A tool for every tRPC procedure** – many small tools that the model has to combine, write access by default, and descriptions meant for no one.
- **The organization as a tool argument** – the model would choose the tenant, and one approval would cover all of the user's organizations.
- **The organization's ID in the grant** – access would come back by itself when someone is invited again.
- **API keys** – no consent page, but a long-lived secret that the user has to copy.
- **Fetching the metadata document when a client connects**, with an allowlist of URLs – both CIMD and MCP recommend fetching, and changes would arrive by themselves. But sign-in and refreshes would depend on the client's site, which can be down or refuse requests from Workers, [as ChatGPT's has](https://github.com/cloudflare/workers-oauth-provider/issues/333). Each runtime would also need a transport that connects only to the address it has checked, because a plain `fetch` on Bun resolves the host again and could reach an internal one.
- **Fetching only Gemini's documents** – the host is fixed, so it would be safe, and it would refuse IDs that Google never issued and follow new redirect URIs. But those IDs do no harm, connecting would depend on Google's site, and the format of the ID would still have to be known to tell Gemini from Google's other products.
- **Any ID on Google's host**, or any redirect URI on the other – both serve other products, and accounts that others control.
- **Gemini on by default** – every deployment with MCP would trust a format that Google does not document, without anyone having decided that.
- **A separate worker, `apps/mcp`** – the tools share the rules of the API, which would have to move to a package ([ADR-0008](./0008-workspace-layout.md)), and consent and tokens would stay with Better Auth in the API. Reconsider it when MCP measurably slows the API down, or needs its own scaling, releases or database role.

## Consequences

While MCP is off, its endpoints are closed, but its tables stay and its code makes the API worker larger. A project that will not use it can [remove it](../recipes/mcp-server.md#remove-it).

Assistants that can only register themselves cannot connect. The server announces support for metadata documents, so a client whose URL is not registered tries it and gets `invalid_client`.

A registered document is a copy. If the client starts to use a new redirect URI, it cannot connect with it until an operator runs the command again, and one that it withdraws stays allowed until then. Without a key, whoever steals a refresh token can use it, and the theft shows only when an old token is used again. Reconsider keys before adding a tool that changes something.

Google documents neither the format of Gemini's IDs nor that it uses metadata documents: [its guide](https://developers.google.com/connected-apps/mcp/oauth) asks for dynamic registration. The format is what Gemini sent in December 2026, and [an ID reported in July 2026](https://github.com/home-assistant/core/issues/176282) also ended in the name of the server. If Google changes it, new connections fail with `invalid_client`, or with `invalid_redirect` if only the address changes, until `apps/api/mcp/gemini.ts` is updated. No other client is let in by that, and the change does not end existing connections as long as Gemini keeps their IDs. Whether they last at all beyond the second refresh [is not tested](../recipes/mcp-server.md#limitations). If Gemini starts to require a signature, its token requests fail until the server checks keys.

An approval lets in whoever started the request, as with any hosted assistant: someone can start in their own Gemini and send another person the link. The server cannot tell whose Google account an ID belongs to, so the consent page asks users to connect only what they started.

A new tool must take the organization and the role from its `McpGrant`, never from its input, and a new kind of access needs a new scope.
