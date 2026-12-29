# ADR-0029 Limit anonymous auth requests per client in Postgres

## Context

Better Auth's rate limiter counts in memory by default. Worker isolates and container replicas don't share memory, so a client rarely reaches a limit. The cap per email address ([ADR-0010](./0010-auth-email-limit.md)) does not slow someone who works through many addresses.

## Decision

Outside development, count requests per client address and endpoint in Postgres, with the counter that also caps emails. `hooks.before` enforces the limit on `CLIENT_LIMITED_PATHS` (`apps/api/lib/rate-limit.ts`), and Better Auth's limiter is off.

- **An endpoint is listed if, without a session, it sends email, creates accounts, checks a credential or writes to the database.** Others would pay for a write without need. `/callback/:id` is not listed, because it needs the state that `/sign-in/social` stores.
- **The OAuth endpoints for [MCP](./0031-mcp-server.md) are not listed**, although `/oauth2/token` and `/oauth2/revoke` check a credential. Codes and tokens are too long to guess, and without a valid one nothing is written. A hosted assistant refreshes the tokens of all its users from a few addresses, so this limit would disconnect them.
- **60 requests per 10 minutes**, because offices and mobile networks share an address: 30 people can sign in at once, with two tries each. With the same count, a longer window locks them out for longer, and a shorter one lets a script do more.
- **An error while counting fails the request.** The endpoints need the same database, so letting requests through would not keep sign-in working.
- **Clients without an address share one counter per endpoint**, and the API logs a warning. Not limiting them would hide a misconfigured proxy.

## Alternatives

- **Better Auth's `storage: "database"`** – every admitted request restarts its window, so the count resets only after a pause as long as the window. An office whose requests never pause that long is refused in the end, even at a rate within the limit.
- **Better Auth's `customStorage`** – the counter, its cleanup and the list of endpoints would still be ours, and the 429 would not tell people how long to wait.
- **Cloudflare's rate limiting binding or a WAF rule** – both count per location, not globally, and the container has no binding. A WAF rule also needs setup in every zone, but is worth adding against floods, because it stops them before the Worker.

## Consequences

- Nothing else limits an endpoint per client, so those of a new sign-in method must be listed. A test catches a missing one only under Better Auth's `/sign-in` and `/sign-up` paths.
- Each request to a listed endpoint costs a database write, even when refused.
- The database holds IP addresses, for [about an hour](../security/personal-data.md).
- Someone who shares an address with an attacker can be locked out until the window ends.
- An attacker with many IP addresses gets around the limit. ADR-0010 still caps the emails.
