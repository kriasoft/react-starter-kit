# ADR-0001 A hint cookie routes `/`

## Context

`/` serves the marketing page to visitors and the app to signed-in users. The site worker has to choose on every request, without owning auth logic.

## Decision

The API worker sets a dedicated cookie with the value `1` that follows the session cookie: a response that sets, renews or clears that one does the same to the hint. A session check that finds no session clears it too. To route `/`, the site worker checks only whether that value is `1`: it neither asks the API nor reads the session cookie. [Sessions](../auth/sessions.md#auth-hint-cookie) lists the cookie names and lifecycle.

The cookie is a routing hint, **not a security boundary**. The API remains the only authority on sessions.

## Alternatives

- **Validate the session through the API** – adds a round trip and a point of failure to every visit to `/`, marketing page included.
- **Read the Better Auth session cookie** – ties the router to a cookie name and format the auth library can change, and its presence does not prove the session is valid either.

## Consequences

The hint can be wrong, and neither case grants access: a stale one costs a redirect to `/login`, a missing one shows a signed-in user the marketing page. The response for `/` depends on a cookie, so it must not be cached.
