---
url: /adr/0001-auth-hint-cookie.md
---
# ADR-0001 A hint cookie routes `/`

## Context

`/` serves the marketing page to visitors and the app to signed-in users. The site worker has to choose on every request, without owning auth logic.

## Decision

The API worker sets a dedicated cookie with the value `1` when a session is created, and clears it on sign-out or when a session check finds no valid session. To route `/`, the site worker checks only whether that value is `1`: it neither asks the API nor reads the session cookie. [Sessions](/auth/sessions#auth-hint-cookie) lists the cookie names and lifecycle.

The cookie is a routing hint, **not a security boundary**. The API remains the only authority on sessions.

## Alternatives

* **Validate the session through the API** – adds a round trip and a point of failure to every visit to `/`, marketing page included.
* **Read the Better Auth session cookie** – ties the router to a cookie name and format the auth library can change, and its presence does not prove the session is valid either.

## Consequences

The hint can be wrong, and neither case grants access: a stale one costs a redirect to `/login`, a missing one shows a signed-in user the marketing page. The response for `/` depends on a cookie, so it must not be cached.
