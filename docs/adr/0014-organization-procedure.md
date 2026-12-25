# ADR-0014 Establish organization scope for tenant procedures

## Context

[ADR-0013](/adr/0013-every-user-has-an-organization) establishes who owns tenant data: organizations, not users. This ADR covers how a procedure establishes which organization the caller can act in.

Two facts make this non-obvious. A session outlives membership, so a removed member keeps a valid session. The session's selected organization is shared by every tab, so another tab can change it at any time.

## Decision

Procedures take the organization ID as explicit input, from the same scope as the client query key. Each call verifies current membership before the handler runs. `organizationProcedure` in `apps/api/lib/trpc.ts` does this and passes the verified `ctx.organizationId` and `ctx.memberRole` on.

Verifying membership is not filtering rows. Handlers scope every read and write by `ctx.organizationId`, never by the input, because a later `.input()` can overwrite a same-named field. Handlers also check `ctx.memberRole` before operations that only some roles may perform.

## Alternatives

- **Read the organization from the session** – another tab can change it, so a response can be cached under the wrong key, and it does not prove membership.
- **Check membership inside each handler** – easy to forget, and each procedure then has its own rule.

## Consequences

- Each call runs one uncached membership lookup, including every call in a single HTTP batch. A removed member loses access on the next request.
- A handler that scopes by the input instead of `ctx` breaks the guarantee, and the types do not catch it.
