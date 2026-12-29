# ADR-0029 Limit anonymous auth requests per client in Postgres

## Context

Better Auth's own rate limiter counts in memory, and Cloudflare spreads requests over many Worker isolates, so hardly anyone reaches a limit. The cap per email address ([ADR-0010](./0010-auth-email-limit.md)) does not slow someone who works through many addresses or creates many guests.

## Decision

Count requests per client address and endpoint, with the counter that already caps emails: `CLIENT_LIMITED_PATHS` in `apps/api/lib/rate-limit.ts`, enforced in `hooks.before`. Better Auth's limiter is off.

- **Only endpoints that, without a session, send email, create accounts, check a credential or write to the database.** Other requests are not counted, so they cost no extra write. `/callback/:id` is left out because it needs the state that `/sign-in/social` stores. Nothing limits an endpoint that is not listed, so a test fails when a plugin adds one under `/sign-in` or `/sign-up`.
- **60 requests per 10 minutes**, because offices and mobile networks share an address: 30 people can sign in at once, with two tries each. A longer window would lock all of them out for longer, and a shorter one would let a script do more per hour.
- **An error while counting fails the request.** These endpoints need the same database, so letting requests through would not keep sign-in working.
- **Clients without an address share one counter.** Not limiting them would hide a misconfigured proxy, so the API logs a warning.

## Alternatives

- **Better Auth's `storage: "database"`** – its window restarts with every admitted request, and the count resets only after a full window without any. A limit of 30 per minute refuses the 31st request of an office that sends one every 40 seconds. It also needs a table of its own and two or three queries per request, and new clients never trigger its cleanup.
- **Better Auth's `customStorage`** – would keep its limiter on top of our counter. But the counter, the cleanup and the list of endpoints would still be ours, and its 429 gives the wait only in `X-Retry-After`, not in `Retry-After` or in the message that the forms show.
- **Workers rate limiting binding** – counts per Cloudflare location, approximately and for a minute at most, and does not exist in the container.
- **Cloudflare WAF rule** – has to be set up by hand for every zone, and counts per data center. On the Free plan, that is one rule with a 10-second window. It is still worth adding against floods, because it stops them before they reach the Worker.

## Consequences

- Without Better Auth's limiter, an isolate no longer stops short bursts: it allowed 3 requests a minute for emailed codes, 3 per 10 seconds for other sign-in, and 100 per 10 seconds on most other endpoints.
- Each listed request costs one more write, also when it is refused. The first in a window also deletes expired rows.
- IP addresses are stored for about an hour after the last try, or longer while nobody signs in.
- Someone who shares an address with an attacker can be refused for up to 10 minutes.
- An attacker with many IP addresses is slowed only by ADR-0010's cap on emails. Nothing else limits the guests they create.
