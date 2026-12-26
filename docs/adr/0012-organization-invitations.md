# ADR-0012 Close the gaps in Better Auth's organization invitations

## Context

Better Auth's organization plugin has the invitation endpoints, but leaves gaps:

- Any owner or admin can invite, even with an unverified address or an anonymous user's placeholder address. They can grant roles up to their own, so an admin can grant `admin`.
- Resending skips the plugin's create hooks, so a check placed only there can be bypassed. With nothing pending it creates an invitation, so an outdated list could invite again someone who declined.
- Expiry leaves the row `pending`. Two concurrent invites can both pass the check for an existing invitation.
- Resending keeps the original inviter but hands the email callback the one who resent it. An invitation whose inviter has left cannot be opened.
- Canceling never checks the current status, and rejecting checks it only when it reads the invitation. Both then write unconditionally, and can overwrite an acceptance.
- `listInvitations` mixes statuses in no particular order and caps the rows, so past invitations can crowd out pending ones.
- Removing a member or a member leaving does not stop an earlier invitation from being accepted again, so they can rejoin without a new one.

## Decision

Keep the plugin's endpoints and close the gaps around them, in `apps/api/lib/invitations.ts`:

- **Every invite and resend passes one check in `hooks.before`**: a verified address, a user who is not anonymous, the owner or admin role, and `member` as the only role to grant. The recipient's address must be verified to open, accept or reject an invitation, which is set explicitly because the plugin's default depends on the ID generator. `beforeAcceptInvitation` checks the role again, because a stored invitation can predate the rule, and refuses an invitation whose inviter has left, and one to a current member. The plugin checks neither: for a member it would claim the invitation, fail on the unique membership and restore it to pending.
- **Each member has one role.** `beforeUpdateMemberRole` refuses a comma-separated list, which the plugin accepts, because the app's role rules read one role.
- **A partial unique index allows one pending invitation per organization and address.** A pending one that can no longer be accepted (expired, its inviter has left or rejoined since, or it grants another role), or will be within a minute, is replaced: it is marked as expired before the endpoint, which ignores expired ones, and canceled in `beforeCreateInvitation`. Canceling it earlier would lose it when the plugin then refuses the new one, for example at `invitationLimit`. The loser of two concurrent invites gets the plugin's own "already invited" answer.
- **A resend never creates an invitation, except to replace one that can no longer be accepted.** `beforeCreateInvitation` refuses it, at the point of creation, so an answer that comes in during the request cannot slip through. The hook does not get the request, so it reads it with `getCurrentAuthEndpointContext()` from `@better-auth/core/context`. The email names the original inviter, as the invitation page does.
- **Canceling and rejecting claim the row first**, with an update that only matches `pending`.
- **An invitation is usable only while its inviter's current membership began at or before it was created.** A rejoin is a new membership, so it does not revive what the member sent before leaving. Acceptance checks this, and so does the replacement check.
- **Removing or leaving cancels the member's pending and accepted invitations**, or one could let them back in. Accepted ones too: a failed acceptance is restored to pending unless it was canceled meanwhile, so a restore after the member left or was removed finds nothing to restore. A leave by a non-member is refused, so one cannot slip in between an acceptance's membership and its cleanup. The plugin runs no hook on leave, so `hooks.before` does it, before the endpoint, and fails the request if it cannot read the session: a failure after leaving would report an error to someone who has left and still holds the invitation. If the endpoint refuses a sole owner's departure after cleanup, their pending and accepted invitations have already been canceled. That is harmless: they remain a member, accepting an invitation to a current member is refused, and an accepted invitation grants nothing, so only its recorded status changes.
- **Invitations have their own email limits**, 5 per hour per recipient and 20 per hour per sender, counted as described in [ADR-0010](./0010-auth-email-limit.md). The sender is a user, not an organization, because one user can own several.
- **The pending list is a tRPC query**, `invitation.listPending`. Managers get every pending row, expired ones included, flagged `isUsable`. Other members get none.
- **The recipient's own list is a separate query**, `invitation.listReceived`. The plugin's `listUserInvitations` fails for an unverified address and includes invitations that cannot be accepted. This one hides both, and organizations the user already belongs to.

## Alternatives

- **Own procedures instead of the plugin's endpoints** – a transaction could make the database changes atomic, but not the email, and the plugin's endpoints would have to be disabled, with accepting, permissions and active-organization handling written again.
- **Counting invitations against the limit for auth emails** – five invitations could then keep someone from getting a sign-in code for an hour.

## Consequences

Success of an invite means that the invitation exists, not that the email was sent: the plugin only logs a failed delivery. Nor is it sent to someone who has [turned these emails off](./0024-email-suppression.md). The UI must not claim otherwise. Recovery is a resend, or the recipient finding the invitation in their own list, which only onboarding shows.

A resend that races a cancel or a decline can still email a link that no longer works. Replacing an invitation expires the old link even when the new invite is then refused. After a rejoin, an older link still opens with a Join button, because the plugin's check for it passes; accepting is refused, so the page shows an error. This is accepted, because it is rare and gives no access.

Two invitations to one address can overlap: the first acceptance frees the pending index before its membership exists, so a second invitation can be sent and accepted. If the member is removed between the two membership writes, the second can recreate it. Closing this needs the same lock as the next point, so it is accepted too. An invite that passes the membership check just before a removal or leave can land after its cleanup, leaving a pending invitation. This is accepted: closing it needs a lock on the organization and address.

A member can still have a pending invitation: one sent while they accepted an earlier one, or their own if activating the organization failed after the membership was created. The adapter runs without transactions, so the two writes are not atomic. It grants nothing, and leaving or removal cancels it. The pending list shows it as usable, because it checks the inviter, not the recipient; accepting refuses it.

An unverified owner or admin can still list and cancel pending invitations, because neither sends anything or gives access.

Anyone who may invite can use up a recipient's hourly limit and so delay invitations from others. They cannot delay sign-in codes. The sender's budget is charged first, so an exhausted sender cannot use the recipient's; a recipient's rejection can still use the sender's. The limit is off in development.

With billing configured, inviting and accepting also check the plan's member limit ([ADR-0019](./0019-member-limits.md)). The plugin's own limits apply either way: 100 members on accept (`membershipLimit`) and, by default, 100 pending invitations on create (`invitationLimit`).
