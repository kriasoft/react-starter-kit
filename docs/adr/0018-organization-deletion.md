# ADR-0018 A live subscription blocks deleting an organization

## Context

Better Auth deletes an organization with its members and invitations. Its Stripe plugin first asks Stripe, and refuses while a subscription is live. That leaves gaps:

- A checkout page can stay open for a day. Paid after the deletion, it charges for an organization that no longer exists. The plugin does not look at checkouts.
- While billing is off, the plugin and its check are absent, but Stripe goes on charging.
- `subscription` has no foreign key, because the plugin also allows user IDs in it, so its rows stay. A late webhook could then mark one as active.

## Decision

Keep the plugin's endpoint and its check, and close the gaps around them in `apps/api/lib/organization-hooks.ts`:

- **A live subscription blocks the deletion**, also one that is unpaid, paused, or canceled but still running. The user cancels it in Billing first.
- **Stripe decides, not the database**, where a lost webhook leaves a stale row. So the page only warns, and still offers the deletion.
- **While billing is off, the database decides**, because there is nothing better to ask. A stale row then blocks the deletion until an operator corrects it.
- **Open checkouts are expired in `beforeDeleteOrganization`**, which the Stripe plugin runs before its own check. The order matters: the check then finds the subscription of a checkout that was paid earlier. One paid at that very moment cannot be expired, which stops the deletion, and a retry finds its subscription. An error from Stripe stops the deletion too.
- **`subscription` rows are removed in `afterDeleteOrganization`**, not before, because the plugin can still refuse. Stripe keeps the billing history, and later webhooks find nothing to update.
- **The deletion is final.** Typing the name guards against accidents.

## Alternatives

- **Cancel the subscription as part of the deletion** – one step less, but hides a decision about money, and can fail halfway.
- **Soft delete with a restore period** – kinder, but every query needs a filter, and a job has to purge the rows.
- **Cancel in the webhook what was paid after the deletion** – would also catch late payments, but moves money automatically, with refunds to decide on.

## Consequences

An owner whose subscription is canceled for the end of its period has to wait until then to delete the organization.

In rare cases, a deleted organization can still be charged, and again in every period. The app no longer shows that subscription, so an operator has to cancel and refund it in Stripe:

- An owner or admin starts a checkout while the deletion runs.
- The organization's first two checkouts were started at the same moment. The plugin then creates two Stripe customers, but the organization keeps the ID of only one, and only that one is checked.
- A subscription is `incomplete` in Stripe, and its first payment is completed later. A new checkout is refused for it, but a deletion is not: Billing does not show it, so the owner could not cancel it, only wait for Stripe to expire it.
- Billing is turned off while a checkout is open, or before the webhook of a paid one arrives. The row then stays `incomplete`, which does not block the deletion, because an abandoned checkout leaves the same row.

The Stripe customer stays, with its invoices.

The adapter runs without transactions, as is Better Auth's default. If the deletion fails after the members are gone, the organization stays without anyone in it, and nobody can open it. A foreign key to `organization.id` that does not cascade causes this whenever its table has a row for the organization. If only removing the `subscription` rows fails, the request reports an error, but the organization is gone. In both cases the user is no longer a member, so the app moves them on, and an operator has to remove the leftovers.
