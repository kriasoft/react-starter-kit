# ADR-0010 Limit auth email requests per address in Postgres

## Context

Better Auth's rate limiter keys every counter on client IP and path, and keeps it in the memory of one Worker isolate. An attacker who spreads requests across IPs is not slowed, so they can flood an address with codes and links. And while Better Auth limits wrong guesses per code (`allowedAttempts: 3`), a send after the third one issues a new code with a fresh counter, so the codes issued, and with them the guesses, are unbounded.

## Decision

Count requests for auth emails per lowercased address: 5 per hour, in a fixed window anchored at the first counted request, in staging and production. See `apps/api/lib/email-limit.ts`.

- **Counters in Postgres**, one atomic upsert per request, timed by the database clock. Every isolate and instance sees the same count without new infrastructure. A database error during admission fails the request closed.
- **Admission before issuance.** A Better Auth `hooks.before` middleware decides before the endpoint runs, because the endpoint renews the code, or issues one with fresh guesses, even when the email is never sent. A rejected request leaves any outstanding code untouched.
- **One limit per address, shared by every auth email route and OTP type**, so switching route, type or letter case gains nothing. The 429 is the same for registered and unknown addresses.
- **A resend renews the code** (`resendStrategy: "reuse"`). It sends the same code while that is valid, sets its expiry to five minutes from now and keeps its count of wrong guesses. A resend therefore does not cancel the email on its way, and one send still allows at most three wrong guesses.
- **Separate budgets for other emails.** The key of a counter starts with its kind. Organization invitations are counted the same way but under their own kinds ([ADR-0012](./0012-organization-invitations.md)), because sharing this budget would let an invitation lock someone out of sign-in.

The cap bounds the codes issued, and so the guesses, only while every route that sends to an address is covered and Better Auth keeps its per-code attempt limit.

Renewal lets a code live longer than five minutes, but for about 45 minutes at most: it needs a send every five minutes, and two adjacent windows admit nine in a row. That adds no guesses, which are counted per code, but gives someone who has seen the code more time to use it.

The window trades lockout against volume. Anyone can exhaust an address's limit: one exhausted window delays legitimate email requests by up to an hour, and repeated exhaustion extends that. A longer window would allow fewer emails and guesses but lock out for longer. Passkeys and Google help only users who have set them up.

## Alternatives

- **Better Auth's limiter with `storage: "database"`** – shares the counters across isolates, but they are still keyed on IP and path.
- **Captcha** – raises the cost per request but sets no ceiling per address, and needs a provider key and UI. It complements the cap.
- **A new code for every send** – the plugin's default. Each code lives five minutes at most, but a resend cancels the one on its way, and people enter the first email that arrives.
- **Counting in the email callback** – too late: the code has already been stored, and Better Auth swallows the callback's errors.

## Consequences

Reuse needs a stored code that can be read back, so codes are encrypted with `BETTER_AUTH_SECRET` (`storeOTP: "encrypted"`). With `"hashed"` every send silently issues a new code. After a change of the secret, outstanding codes cannot be read. Checking one fails and discards it; resending one fails until it expires, within five minutes, and each try counts toward the limit.

A route that emails an address must be gated on the address it actually mails before it issues a code or link. `AUTH_EMAIL_PATHS` lists the covered routes and the Better Auth options that would add uncovered ones. The guarantee is per address, not per mailbox: aliases and forwarding can lead several addresses to one inbox. A request that opens a window prunes a bounded batch of expired rows, best effort: errors are logged, and rows may remain during inactivity. The batch bounds rows, not latency; the request awaits the delete unless `advanced.backgroundTasks.handler` runs it in the background.
