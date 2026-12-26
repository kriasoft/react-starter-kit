# ADR-0018 Deleting an organization never touches its subscription

## Context

Better Auth deletes an organization with its members and invitations. Its Stripe plugin first asks Stripe, and refuses while a subscription is live. Two gaps remain:

- A checkout page can stay open for a day. Paid after the deletion, it charges for an organization that no longer exists. The plugin does not look at checkouts.
- `subscription` has no foreign key, so its rows stay. A late webhook could then mark one as active.

## Decision

Keep the plugin's endpoint and its check, and close the gaps around them in `apps/api/lib/organization-hooks.ts`:

- **A live subscription blocks the deletion**, also one that is canceled but still running. It can also be unpaid or paused. The user cancels it from Billing, which shows each of them. Stripe decides, not the database, where a lost webhook leaves a stale row: the page only warns, and still offers the deletion. Canceling it as part of the deletion would hide a decision about money, and could fail halfway.
- **Open checkouts are expired in `beforeDeleteOrganization`**, by the same function as before a new checkout. The Stripe plugin runs that hook before its own check. The order matters: a checkout paid earlier is found by the check. One paid in between cannot be expired, which stops the deletion, and a retry finds its subscription. If Stripe cannot be reached, nothing is deleted either.
- **While billing is off, a live subscription in the database blocks the deletion.** The Stripe plugin is then absent, but Stripe goes on charging.
- **`subscription` rows are removed in `afterDeleteOrganization`**, not before, because the plugin can still refuse. Stripe keeps the billing history, and the webhooks ignore rows they cannot find.
- **The deletion is final.** Typing the name guards against accidents.

## Alternatives

- **Soft delete with a restore period** – kinder, but every query needs a filter, and a job has to purge the rows.
- **Canceling in the webhook what was paid after the deletion** – would also catch late payments, but moves money automatically, with refunds to decide on.

## Consequences

Four rare cases can still charge for a deleted organization, and need a refund in Stripe:

- An owner or admin starts a checkout in the moment between the expiry and the deletion.
- The organization's first two checkouts were started at the same moment. The plugin then creates two Stripe customers, but the organization keeps the ID of only one, and only that one is checked.
- A subscription is `incomplete` in Stripe, which the plugin does not count as live, and its first payment is completed later. A new checkout is refused for it, but a deletion is not.
- Billing is turned off while a checkout is open, and the organization is deleted before the checkout expires, or before the database learns that it was paid. Its `incomplete` row does not block the deletion, because an abandoned checkout can leave one indefinitely.

The Stripe customer stays, with its invoices.

The adapter runs without transactions. If the deletion fails after the members are gone, the organization stays without anyone in it, and nobody can open it. If only removing the `subscription` rows fails, the request reports an error, but the organization is gone. In both cases the user is no longer a member, so the app moves them on, and an operator has to remove the leftovers.
