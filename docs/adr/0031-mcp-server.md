# ADR-0031 An MCP connection belongs to one membership

## Context

An assistant that asks “Can I invite three more people to Acme?” needs a user's permission, for one organization. A session gives neither: it can do all that the user can, in all of their organizations, and its `activeOrganizationId` need not be the one they see ([ADR-0020](./0020-organization-urls.md)). Not every project made from the kit needs such an endpoint.

## Decision

**MCP is a route of the API worker, at `/mcp`, and off unless `MCP_ENABLED` is `true`.** People paste the address into their assistant, so it is short, and `mcp` is a reserved slug ([ADR-0020](./0020-organization-urls.md)). Clients and tokens are bound to the full URL, so changing it disconnects everyone. The endpoint is stateless: each request gets its own MCP server and looks up its own grant.

**Better Auth is the authorization server, with an allowlist of its endpoints.** `@better-auth/mcp` and the official SDK implement the protocols. Some of the provider's endpoints let any signed-in user manage clients, so only those that the kit uses are open (`OAUTH_PATHS`), and an update cannot add one unnoticed.

**The user picks the organization on the consent page, and the grant refers to their `member` row.** The ID of the membership is the `referenceId` of the consent and the refresh tokens, with a foreign key that cascades, and a claim of the access token. Whoever leaves an organization loses the grant with the row, and joining again makes a new one. Each authorization asks for consent, even from a client the user has approved before, because the request cannot say which organization it is for.

**A token limits what a client may ask, and the database decides what it gets.** The scopes come from the token. The consent, the client, the membership and its role are read on each request (`findMcpGrant()`), so disconnecting, leaving and a changed role apply at once. Only the loss of a refresh token leaves access until the access token expires.

**The kit disconnects clients itself.** Better Auth's endpoint deletes the consent but leaves the refresh tokens, which would work again once the user reconnects. `disconnectMcpClient()` deletes both. Access tokens from before the current consent are refused, and no token is issued without a consent, because an authorization code can outlive it.

**An operator registers the clients.** Anonymous registration lets anyone fill the table and show a trusted name on the consent page. With client ID metadata documents, the server fetches a URL that the client chose, which can lead to an internal address. Checking the host first does not help, because a plain `fetch` resolves it again.

**A tool answers one question of a user, with the app's own rules.** It calls the functions that the app's checks use, as `get_invitation_capacity` does with `countPlaces()`, so that the two cannot drift apart. An expected “no” is an ordinary result, not an error.

## Alternatives

- **A tool for every tRPC procedure** – many small tools that the model has to combine, write access by default, and descriptions meant for no one.
- **The organization as a tool argument** – the model would choose the tenant, and one approval would cover all of the user's organizations.
- **The organization's ID in the grant** – access would come back by itself when someone is invited again.
- **API keys** – no consent page, but a long-lived secret that the user has to copy.
- **A separate worker, `apps/mcp`** – the tools share the rules of the API, which would have to move to a package ([ADR-0008](./0008-workspace-layout.md)), and consent and tokens would stay with Better Auth in the API. Reconsider it when MCP measurably slows the API down, or needs its own scaling, releases or database role.

## Consequences

While MCP is off, its endpoints are closed, but its tables stay and its code makes the API worker larger. A project that will not use it can [remove it](../recipes/mcp-server.md#remove-it).

Assistants that can only register themselves, or only identify themselves with a metadata document, cannot connect. Revisit metadata documents when the runtime has a fetch that connects only to the address it has checked.

A new tool must take the organization and the role from its `McpGrant`, never from its input, and a new kind of access needs a new scope.
