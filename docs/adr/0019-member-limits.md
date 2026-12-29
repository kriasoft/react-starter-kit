# ADR-0019 Pending invitations count toward the member limit

## Context

Each plan includes a number of members (`packages/shared/plans.ts`). Better Auth compares members with its `membershipLimit` when an invitation is accepted, but not when one is sent. An organization could then send invitations that nobody can accept, and the invited person would be the one to find out. A plan can also shrink while invitations are pending.

## Decision

While billing is configured, `apps/api/lib/invitations.ts` checks the plan's limit twice:

- **Inviting** needs a free place. Members and usable pending invitations each hold one. The recipient's own invitation is left out, so a full organization can still resend, but renewing an expired invitation needs a place like any other invite. Over the limit, nothing can be resent, or a resend would extend a reservation that the plan has no place for.
- **Accepting** compares members only, so invitations never block each other. A refused invitation stays pending, and can be tried again until it expires.

**A downgrade or a lapsed subscription removes nobody.** Existing members keep access, and nobody can be added until there is room. The billing page says so before a switch to a plan with fewer places than there are members.

**Without billing, plans do not apply.** Every organization would be stuck on the free one. Only the fixed `membershipLimit` of 100 remains.

## Alternatives

- **Checking only on accept** – one option to set, but the person invited finds out, not the owner who can fix it.
- **Checking only on invite** – misses a downgrade between inviting and accepting.
- **A database trigger** – closes the race below, but puts plan rules into SQL.
- **Billing per member (`seatPriceId`)** – another pricing model.

## Consequences

An unanswered invitation holds its place until someone cancels it, or until seven days after it was last sent.

Concurrent requests can exceed the limit, which is accepted. The plugin counts members, claims the invitation and adds the member in separate statements without a transaction, and a lock taken in a hook is released before the last one. It takes two things:

- More usable invitations than free places: after a downgrade, or when invites ran at once or while someone was joining.
- Several people accepting at the same moment. The excess is at most the number of surplus invitations.

The plugin's `addMember`, a server-only call that nothing uses, checks only `membershipLimit`. Code that starts to use it has to check the plan itself.
