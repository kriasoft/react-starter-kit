# ADR-0028 A webhook reads the subscription from Stripe, not from the event

## Context

The `subscription` table decides an organization's plan and limits. The Stripe plugin's webhook handlers can leave it wrong for good:

- They log their own errors and answer 200, so Stripe does not send the event again.
- They can write an old state over a newer one, because Stripe delivers events out of order and repeats failed ones for days.
- They can write to the row of another subscription. The plugin reuses the row of an abandoned checkout, and a customer can have several subscriptions.

## Decision

The plugin's endpoint verifies the signature and turns an error into a 400, but its subscription handlers are off. `syncSubscription()` in `apps/api/lib/subscription-sync.ts` does their work, and `billing.end` uses it too.

- **The event leads to the organization, by its metadata or its Stripe customer.** A subscription from the Dashboard can lack the metadata. Of two checkouts started at once, one can have a customer that the organization did not keep.
- **A failure is an error, so that Stripe tries again.** Events that are not for us get a 200, or Stripe would repeat them for days and could turn the endpoint off. If several organizations match, or the subscription is recorded for another one, that is an error too: a guess could give the plan to the wrong organization, and a 200 would hide it.
- **The organization's row is locked before asking Stripe.** Otherwise, of two calls at once, the one with the older answer could write last. The lock also keeps the organization from being deleted before the write.
- **A row belongs to one Stripe subscription for good.** The row of a checkout is taken only while it has none; otherwise the subscription gets a row of its own. Neither happens for a price that is none of our plans, or while the subscription is `incomplete` or `incomplete_expired`, so the row of an unpaid checkout stays free for the next one.
- **A row that has a subscription follows it in every status, and with any price.** With an unknown price it keeps its plan, but a cancellation must still arrive. Trial dates are never cleared, because they show that the trial has been used. `createdAt` is Stripe's, because the newest of two equal subscriptions decides the plan, and events can arrive in any order.
- **The plugin writes a plan only to a row without a Stripe subscription.** It does so when someone starts a checkout or returns from one, and reads the row some time before. `protectSyncedSubscriptions()` adds the condition to the plugin's own `UPDATE`, because a check before it would leave a gap.

## Alternatives

- **Make the plugin's handlers fail** – a repeated event could still overwrite newer state.
- **Correct the row after the plugin's handlers** – nothing would restore the row of another subscription.
- **Compare the time of the event with the row** – Stripe's times are in seconds, so two changes can have the same one.

## Consequences

While Stripe answers, the sync holds a database connection, and other syncs, changes to members' roles, removals and the deletion of that organization wait. Keep the timeout of the request short.

A late event can give the row of a checkout to an earlier subscription that started from it. Returning from the new checkout then activates nothing, and its plan waits for the webhook.

The plugin's webhook callbacks never run. Before using another of its features, check which fields `syncSubscription()` must write, and what the plugin writes itself.

The plugin's handlers can come back once they report failures, keep the current state when events are late or simultaneous, and never write to the row of another subscription.
