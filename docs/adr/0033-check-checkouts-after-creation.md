# ADR-0033 A checkout is checked after it is created, not before

## Context

An organization must not pay for two subscriptions. A check before the Stripe plugin creates a checkout cannot ensure that: two upgrade requests at the same moment both pass it, and both checkouts can be paid. On a first upgrade, each request can also create a Stripe customer, and the second replaces the first in the database.

The plugin has no place for a lock around both the check and the creation: one taken in a hook ends with the hook, and a transaction around the endpoint would block the plugin's own queries, because a request has one database connection.

## Decision

**A checkout can be paid only by someone who has its URL, so the API creates it first, then checks, and only then returns the URL.** `enforceSingleSubscription()` in `apps/api/lib/stripe.ts` runs in an `after` hook of the upgrade endpoint:

- **Only the customer's newest open checkout may go on, and it expires the others.** Whichever of two checkouts is created later, its request sees the other one. "Newest" is by time, then ID, so that all requests agree.
- **Subscriptions are checked last**, because another checkout can be paid until it is expired. Any that has not ended in Stripe refuses the upgrade.
- **An organization keeps its first Stripe customer.** `protectBillingWrites()` lets the plugin's `UPDATE` set one only where there is none, and a checkout for any other customer is refused.

After a refusal, an error or a crash, nobody has the URL, and there is no lock to release.

## Alternatives

- **An idempotency key shared by an organization's requests** – Stripe repeats a saved error for the same key, and refuses other parameters, for at least 24 hours. One error could block every plan for a day.
- **A claim in the database** – needs a schema change and an expiry, and blocks upgrades after a crash until it expires.
- **Stripe's limit of one subscription per customer** – a Dashboard setting, which the code cannot rely on. It can also go by email address, and then one person could not pay for two organizations.

## Consequences

- A second upgrade can expire a checkout that someone already has open.
- A refused checkout can stay open in Stripe for up to a day, and a refused first upgrade can leave an unused customer. Neither can be charged.
- The URL must have no other way out: do not return a subscription checkout from another endpoint without this check, or turn on Stripe's recovery emails for expired checkouts.
- Stripe must list a new checkout at once, and the subscription of a paid one as soon as that is no longer open. It [recommends its lists](https://docs.stripe.com/search#data-freshness) for reading what was just written, but does not guarantee this explicitly.
