# ADR-0019 Pending invitations count toward the member limit

## Context

Each plan includes a number of members (`apps/api/lib/plans.ts`). Better Auth compares members with `membershipLimit` when an invitation is accepted, but not when one is sent. Owners could then send invitations that nobody can accept, and the invited person would be the one to find out.

A plan can also shrink while an organization is full, and the plugin's adapter runs without transactions.

## Decision

While billing is configured, two checks in `apps/api/lib/invitations.ts` compare with the limit of `findOrganizationPlan()`:

- **Inviting** needs a free place. Members and usable pending invitations each hold one; an invitation that can no longer be accepted holds none. The recipient's own invitation is left out, so a resend fits in a full organization, while renewing an expired invitation needs a place like any other invite. While members and reservations together exceed the limit, nothing can be resent, or a resend would extend a reservation that the plan has no place for. Links already sent work until members alone fill the plan.
- **Accepting** compares members only, so invitations never block each other. A refused invitation stays pending.

The invite check runs in `hooks.before`, after the caller is known to be an owner or admin, so nobody else learns that an organization is full, and before the email limits, so that a refusal does not use them up. The accept check runs in `beforeAcceptInvitation` rather than in a `membershipLimit` function. The plugin calls that function first, and would tell a member, or the holder of an invitation that is no longer usable, that the organization is full.

**A downgrade or a lapsed subscription removes nobody.** Existing members keep access, and nobody can be added until there is room.

**Without billing, plans do not apply.** Nobody could leave the free plan, whose only member is the owner. The fixed `membershipLimit` of 100 then remains. The plugin also uses it as the default page size of the member list, so the Members page loads everyone. A test keeps every plan within it.

## Alternatives

- **Checking only on accept** – one option to set, but the person invited finds out, not the owner who can fix it.
- **Checking only on invite** – misses a downgrade between inviting and accepting.
- **A database trigger** – closes the races below, but puts plan rules into SQL.
- **Billing per member (`seatPriceId`)** – another pricing model.

## Consequences

An unanswered invitation blocks a place until seven days after it was last sent, unless someone cancels it. Each resend starts the seven days again. The Members page shows this to owners and admins. That includes the rare one left over for someone who is already a member ([ADR-0012](./0012-organization-invitations.md)).

Concurrent requests can exceed the limit, which is accepted. The plugin counts, claims the invitation and adds the member in separate statements, and a lock taken in a hook is released before the last one. Members can overshoot only if usable invitations outnumber the free places and several people then accept at the same moment. Invitations can outnumber the places after a downgrade, or when several invites see the same free place. Those invites ran at once, or while someone was joining. The excess is at most the number of invitations beyond the free places. Requests that do not overlap cannot exceed the limit.

The plugin's `addMember`, a server-only call that nothing uses, checks only `membershipLimit`. Code that starts to use it has to check the plan itself.
