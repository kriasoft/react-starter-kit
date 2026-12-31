# ADR-0031 An MCP connection belongs to one membership

## Context

An assistant that asks “Can I invite three more people to Acme?” needs a user's permission, for one organization. A session gives neither: it can do all that the user can, in all of their organizations, and its `activeOrganizationId` need not be the one they see ([ADR-0020](./0020-organization-urls.md)). Not every project made from the kit needs such an endpoint.

## Decision

**MCP is a route of the API worker, at `/mcp`, and off unless `MCP_ENABLED` is `true`.** People paste the address into their assistant, so it is short, and `mcp` is a reserved slug ([ADR-0020](./0020-organization-urls.md)). Clients and tokens are bound to the full URL, so changing it disconnects everyone. The endpoint is stateless: each request gets its own MCP server and looks up its own grant.

**Better Auth is the authorization server, with an allowlist of its endpoints.** Some of the provider's endpoints let any signed-in user register clients, so only those that the kit uses are open (`OAUTH_PATHS`), and an update cannot add one unnoticed.

**The user picks the organization on the consent page, and the grant refers to their `member` row.** The ID of the membership is the `referenceId` of the consent and the refresh tokens, with a foreign key that cascades. Whoever leaves an organization loses the grant with the row, and joining again does not bring it back. Each authorization asks for consent, even from a client the user has approved before, because the request cannot say which organization it is for.

**A token limits what a client may ask, and the database decides what it gets.** The scopes come from the token. The consent, the client, the membership and its role are read on each request (`findMcpGrant()`), so disconnecting, leaving and a changed role apply at once. A client that loses only its refresh token keeps access until its access token expires, an hour at most.

**The kit disconnects clients itself.** Better Auth's endpoint deletes the consent but leaves the refresh tokens, which would work again once the user reconnects. `disconnectMcpClient()` deletes both. An access token names its consent, so one from before stays refused after the user connects again. An authorization code can outlive its consent, so no token is issued once the consent is gone.

**An operator registers the clients, and the server never fetches anything about them.** Anonymous registration lets anyone fill the table and show a trusted name on the consent page. A client can still identify itself with the URL of its metadata document (CIMD), as ChatGPT does, once an operator has registered it: `bun mcp:client` reads the document on the operator's computer. [CIMD §9.2](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-client-id-metadata-document-03#section-9.2) allows such pre-registration. No request can then make the server connect to an address that a client chose.

**Gemini is registered once, and its client IDs are recognized by their format.** The Gemini app has a metadata URL for each Google account, so nobody could register them all. One client, `gemini`, holds the settings of all these accounts, and disabling it turns them all off. An account whose URL an operator registered is a client of its own instead. The server accepts exactly the format that Gemini was seen to use (`apps/api/mcp/gemini.ts`), and derives the one redirect URI from the ID. A code can therefore go only to Google's address for that ID.

- **Nothing is fetched**, so an ID that Google never issued is accepted too. Its sender gains no access by that, because they cannot choose where the code goes.
- **A client is saved only when a signed-in member approves it** (`saveGeminiClient()`). Consents and tokens need the row, but anonymous requests reach `geminiDiscovery`, so that only reads. A user can have only a limited number of accounts connected, or a script could approve made-up IDs without end. One that also disconnects them can still add rows, unless the operator limits requests at the edge.
- **A client that nobody is connected through any longer is deleted**, because its ID stands for a person's Google account. This happens whenever someone connects Gemini, but not to a client approved in the last day, which may not have its consent yet. A disabled one stays, or connecting again would undo that.
- **The name is “Gemini”, not “Google”** as in the document. Users know the app by that name, and “Google” would look like signing in with Google.

**Clients get their tokens without a secret or key, and the metadata says so.** Many assistants run on users' devices, which cannot keep a secret. The redirect URIs decide where a code goes, and with PKCE only whoever started the request can exchange it. Some clients, ChatGPT among them, could also sign their requests, but the server would then have to fetch their keys, or an operator keep copies up to date.

**A tool answers one question of a user, with the app's own rules.** It calls the functions that the app's checks use, as `get_invitation_capacity` does with `countPlaces()`, so that the two do not drift apart. An expected “no” is an ordinary result, not an error.

## Alternatives

- **A tool for every tRPC procedure** – many small tools that the model has to combine, write access by default, and descriptions meant for no one.
- **The organization as a tool argument** – the model would choose the tenant, and one approval would cover all of the user's organizations.
- **The organization's ID in the grant** – access would come back by itself when someone joins again.
- **API keys** – no consent page, but a long-lived secret that the user has to copy.
- **Fetching the metadata document when a client connects**, with an allowlist of URLs – both CIMD and MCP recommend fetching, and changes would arrive by themselves. But sign-in and refreshes would depend on the client's site, which can be down or refuse requests from Workers, [as ChatGPT's has](https://github.com/cloudflare/workers-oauth-provider/issues/333). Each runtime would also need a transport that connects only to the address it has checked, because a plain `fetch` on Bun resolves the host again and could reach an internal one.
- **Fetching only Gemini's documents** – the host is fixed, and the server could refuse IDs that Google never issued and follow new redirect URIs. But a made-up ID gives no access, connecting would depend on Google's site, and the server would still have to tell Gemini from Google's other products by the format.
- **Any ID or redirect URI on Google's hosts** – they also serve other products, and accounts that others control.
- **Gemini on by default** – every deployment with MCP would trust a format that Google does not document, without anyone having decided that.
- **A separate worker, `apps/mcp`** – the tools share the rules of the API, which would have to move to a package ([ADR-0008](./0008-workspace-layout.md)), and consent and tokens would stay with Better Auth in the API. Reconsider it when MCP measurably slows the API down, or needs its own scaling, releases or database role.

## Consequences

While MCP is off, its endpoints are closed, but its tables stay and its code makes the API worker larger. A project that will not use it can [remove it](../recipes/mcp-server.md#remove-it).

Assistants that can only register themselves cannot connect. The server announces support for metadata documents, so other clients try their URL and get `invalid_client` until an operator registers it.

A registered document is a copy. If the client starts to use a new redirect URI, it cannot connect with it until an operator runs the command again, and one that it withdraws stays allowed until then.

Nothing requires a key, so whoever steals a refresh token can use it, and the theft shows only when an old token is used again. Reconsider keys before adding a tool that changes something.

Google documents neither the format of Gemini's IDs nor that they are metadata URLs: [its guide](https://developers.google.com/connected-apps/mcp/oauth) asks for dynamic registration. The format can vary, as in [an ID that ends in the server's name](https://github.com/home-assistant/core/issues/176282), which is refused. If Google changes it, or the redirect URI, new connections fail until `gemini.ts` accepts the new one. It must go on accepting the old format, because the provider checks the IDs of connected accounts again on each refresh. If Gemini starts to require signed requests, the server has to check keys. The guide also asks servers not to replace refresh tokens, which the provider does, so connections [may not last](../recipes/mcp-server.md#limitations).

An approval lets in whoever started the request: someone can start in their own Gemini and send another person the link. The server cannot tell whose Google account an ID belongs to, so the consent page tells users to connect only what they started.

A new tool must take the organization and the role from its `McpGrant`, never from its input, and a new kind of access needs a new scope.
