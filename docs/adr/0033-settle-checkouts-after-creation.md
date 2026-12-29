# ADR-0033 A checkout is checked after it is created, not before

## Context

An organization must not pay for two subscriptions. A check before the Stripe plugin creates a checkout is not enough: of two upgrade requests at the same moment, both pass it, and both checkouts can be paid. On a first upgrade, the plugin can also create two Stripe customers, and store the second over the first.

The plugin offers no way to hold a lock from the check to the creation. One taken in a hook ends with the hook, and a transaction around the endpoint would block the plugin's own queries, because a request has one database connection.

## Decision

**A checkout can only be paid by someone who has its URL, and the API holds that back until it has checked.** `settleCheckout()` in `apps/api/lib/stripe.ts` runs in an `after` hook of the upgrade endpoint:

- **Only the customer's newest open checkout goes on, and the others are expired.** Of two requests, the one whose checkout was created last sees the other's, and expires it or is refused. "Newest" is by time, then ID, so that all requests agree, also within one second.
- **Then it looks for subscriptions**, because a checkout completed meanwhile is no longer open.
- **On any refusal or error, the URL does not go out.** The checkout can stay open in Stripe, but nobody can pay it. There is no claim or lock to release, so a crash blocks nothing.
- **An organization keeps its first Stripe customer.** `protectBillingWrites()` adds the condition to the plugin's own `UPDATE`. A checkout for another customer is refused.

## Alternatives

- **An idempotency key from the organization and its latest checkout** – Stripe repeats a saved error for the same key, and refuses other parameters, for at least 24 hours. If the creation fails without a checkout, the key never changes, so one error could block every plan for a day.
- **A claim in the database** – needs an expiry, a cleanup and a schema change, and blocks upgrades after a crash until it expires.
- **Stripe's limit of one subscription per customer** – a setting in the Dashboard, which the code cannot rely on. It can also go by email address, and then one person could not pay for two organizations.

## Consequences

A refused checkout can stay open in Stripe for up to a day. Of two first upgrades at once, the refused one also leaves an unused customer. Neither can be charged. This holds only while the URL has no other way out: do not turn on Stripe's recovery emails for expired checkouts, or return a subscription checkout from another endpoint, without the same check.

A checkout can be replaced just after its URL went out. Its page then says that it has expired.

The check relies on Stripe listing a new checkout at once, and the subscription of a completed one as soon as that is no longer open, even while its payment is still processing. Stripe [recommends its lists](https://docs.stripe.com/search#data-freshness) for reading what was just written, but promises neither in so many words.
