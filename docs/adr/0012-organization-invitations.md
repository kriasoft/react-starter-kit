# ADR-0012 Close the gaps in Better Auth's organization invitations

## Context

Better Auth's organization plugin has the invitation endpoints, but leaves gaps:

- Any owner can invite, even one with an unverified address or none at all, and can grant any role up to their own.
- Resending skips the plugin's create hooks, so a check placed only there can be bypassed. With nothing pending it creates an invitation, so an outdated list could invite again someone who declined.
- Expiry leaves the row `pending`. Two concurrent invites can both pass the check for an existing invitation.
- Resending keeps the original inviter but hands the email callback the one who resent it. An invitation whose inviter has left cannot be opened.
- Canceling and rejecting write the status without checking the current one, and can overwrite an acceptance.
- `listInvitations` mixes statuses in no particular order and caps the rows, so past invitations can crowd out pending ones.

## Decision

Keep the plugin's endpoints and close the gaps around them, in `apps/api/lib/invitations.ts`:

- **Every invite and resend passes one check in `hooks.before`**: a verified address, a user who is not anonymous, the owner or admin role, and `member` as the only role to grant. `beforeAcceptInvitation` checks the role again, because a stored invitation can predate the rule.
- **A partial unique index allows one pending invitation per organization and address.** A pending one that can no longer be accepted is replaced: it is marked as expired before the endpoint, which ignores expired ones, and canceled in `beforeCreateInvitation`. Canceling it earlier would lose it when the plugin then refuses the new one, for example at `invitationLimit`. The loser of two concurrent invites gets the plugin's own "already invited" answer.
- **A resend never creates an invitation, except to replace one that can no longer be accepted.** `beforeCreateInvitation` refuses it, at the point of creation, so an answer that comes in during the request cannot slip through. The hook does not get the request, so it reads it with `getCurrentAuthEndpointContext()` from `@better-auth/core`. The email names the original inviter, as the invitation page does.
- **Canceling and rejecting claim the row first**, with an update that only matches `pending`.
- **Removing a member cancels their pending and accepted invitations**, or one could let them back in. Accepted ones too, because a failed acceptance is restored to pending unless it was canceled meanwhile. **Leaving cancels only pending ones**, so an acceptance under way completes. That leaves one gap: if activation fails after the member leaves, the plugin restores that invitation to pending, and they can rejoin. Canceling accepted ones as well would close it, but would also cancel an acceptance that is completing, so the gap stays open. The plugin runs no hook on leave, so `hooks.before` does it, before the endpoint, and fails the request if it cannot read the session: a failure after leaving would report an error to someone who has left and still holds the invitation. If the endpoint refuses a sole owner's departure after cleanup, their pending invitations have already been canceled. That is harmless: they remain a member, and accepting an invitation to a current member is refused.
- **Invitations have their own email limits**, 5 per hour per recipient and 20 per hour per sender, counted as described in [ADR-0010](/adr/0010-auth-email-limit). The sender is a user, not an organization, because one user can own several.
- **The pending list is a tRPC query**, `invitation.listPending`.

## Alternatives

- **Own procedures instead of the plugin's endpoints** – one transaction could do all of this, but the plugin's endpoints would have to be disabled, and accepting, permissions and active-organization handling written again.
- **Counting invitations against the limit for auth emails** – five invitations could then keep someone from getting a sign-in code for an hour.

## Consequences

Success of an invite means that the invitation exists, not that the email was sent: the plugin only logs a failed delivery. The UI must not claim otherwise, and resending is the way to recover.

A resend that races a cancel or a decline can still email a link that no longer works.

A member can still have a pending invitation: one sent while they accepted an earlier one. It grants nothing, and leaving or removal cancels it. A restored one can let someone rejoin, as described in the Decision.

An unverified owner can still list and cancel pending invitations, because neither sends anything or gives access.

Anyone who may invite can use up a recipient's hourly limit and so delay invitations from others. They cannot delay sign-in codes.

Plan member limits are not checked, neither when inviting nor when accepting.
