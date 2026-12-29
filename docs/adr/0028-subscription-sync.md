# ADR-0028 A webhook reads the subscription from Stripe, not from the event

## Context

Plan and limits follow the `subscription` table, so a lost or wrong update leaves someone who paid on Free, or someone who canceled on Pro. The Stripe plugin's webhook handlers allow both:

- They log their own errors and answer 200, so Stripe does not send the event again.
- They write what the event says. Stripe delivers events out of order and repeats failed ones for days, so an old event can undo a newer one.
- They can write to a row that belongs to another subscription: the one named in the metadata, which the plugin reuses after an abandoned checkout, or any row of the same customer.

## Decision

The plugin's endpoint only verifies the signature. `syncSubscription()` in `apps/api/lib/subscription-sync.ts` does the rest, for webhooks and for `billing.end`:

- **An event only names a subscription.** The state comes from Stripe, so every event, however old, leaves the row up to date.
- **A failure is an error.** Stripe then sends the event again. What can never succeed gets a 200, or Stripe would repeat it for days and could turn the endpoint off: a deleted organization, another product's customer, a new subscription to none of our plans.
- **The organization is the one that the metadata or the Stripe customer names.** A subscription from the Dashboard has only the customer. Of two checkouts started at once, one can have a customer that the organization did not keep, so only the metadata leads to it. The two never name different organizations: the plugin creates a customer for one organization, and writes that organization's random ID to the metadata. Only someone with access to the Stripe account could make them disagree.
- **The organization's row is locked while asking Stripe.** Otherwise, of two calls at once, the one with the older answer could write last. The lock also keeps the organization from being deleted before the write. The request to Stripe has a short timeout and no retries, because others can be waiting for the lock.
- **A row belongs to one Stripe subscription for good.** The row of a checkout is taken only while it has none; otherwise the subscription gets a row of its own. Neither happens while it is `incomplete` or `incomplete_expired`, so the row of an unpaid checkout stays free for the next one.
- **A row that has a subscription follows it in every status, and with any price.** If the price is not one of our plans, such as a retired one, the row keeps its plan and the rest is updated. Ignoring the event would keep a plan after it was canceled. The dates of a trial are never cleared, because they show that it has been used.
- **The plugin writes a plan only to a row without a Stripe subscription.** It does so when someone starts a checkout or returns from one, and reads the row some time before. `protectSyncedSubscriptions()` adds the condition to the plugin's own `UPDATE`, because a check before it would leave a gap.

## Alternatives

- **Make the plugin's handlers fail** – Stripe would repeat the event, and an old one would then overwrite newer state.
- **Correct the row after the plugin's handlers** – they could already have written to the row of another subscription, which nothing would restore.
- **Compare the time of the event with the row** – Stripe's times are in seconds, so two changes can have the same one, and an event does not say what came after it.
- **Fetch before taking the lock** – shortens it, but needs a version number on the row, and a retry when it has changed.

## Consequences

The plugin's webhook callbacks, such as `onSubscriptionUpdate`, never run. Side effects belong in `handleSubscriptionEvent()`, and must be safe to repeat.

Fields that the plugin would write, such as seats of a plan with `seatPriceId`, are up to `syncSubscription()`. Extend it when a plan needs them.

Returning from a checkout activates it only while its row is free. A late event can give the row to an earlier subscription that started from it and has ended. The webhook of the new one then adds a row, and until it arrives the organization stays on Free.

Each event costs a request to Stripe. While it runs, it holds a database connection, and other events, changes to the owners and the deletion of that organization wait.
