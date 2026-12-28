# Webhooks

The `@better-auth/stripe` plugin registers a webhook endpoint at `POST /api/auth/stripe/webhook` and verifies the signature. `syncSubscriptionFromEvent()` in `apps/api/lib/subscription-sync.ts` then updates the database.

## Events Handled

| Stripe Event | Sent when |
| --- | --- |
| `checkout.session.completed` | A checkout is completed |
| `customer.subscription.created` | A subscription is created, by a checkout or in the Dashboard |
| `customer.subscription.updated` | Its plan, billing interval, status, period or scheduled cancellation changes |
| `customer.subscription.deleted` | It has ended |

An event only says which subscription to look at. For each one, the API asks Stripe for its current state and writes that to the `subscription` table. Events can therefore arrive late, twice or in any order. See [ADR-0028](../adr/0028-subscription-sync.md).

These events get a 200 and change nothing, because sending them again would not help:

- when neither the metadata nor the Stripe customer leads to an organization, for example because it was deleted
- for a new subscription that is `incomplete` or `incomplete_expired`: its first payment is due or has failed
- for a new subscription to none of [your plans](./plans.md#paid-plans)

A subscription that has a row already keeps its plan there if it changes to such a price, and the rest is updated. Either way, the API logs a warning, `its price is none of our plans`, because the price can also be missing from the environment variables. If so, add it, then resend one of the subscription's events, [as below](#recovering-a-lost-update).

> [!NOTE]
> The plugin's callbacks that follow a webhook, such as `onSubscriptionUpdate` or `onTrialEnd`, do not run. Add side effects to `syncSubscriptionFromEvent()` instead, and make them safe to repeat.

## Stripe Dashboard Configuration

Register the webhook endpoint in [Stripe Dashboard → Webhooks](https://dashboard.stripe.com/webhooks):

| Field | Value |
| --- | --- |
| Endpoint URL | `https://<your-domain>/api/auth/stripe/webhook` |
| Events | `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted` |

Copy the signing secret (`whsec_...`) to `STRIPE_WEBHOOK_SECRET`.

## Local Development

Use the [Stripe CLI](https://docs.stripe.com/stripe-cli) to forward webhook events to your local dev server:

```bash
stripe listen --forward-to localhost:5173/api/auth/stripe/webhook
```

The CLI prints a webhook signing secret (`whsec_...`) – copy it to your `.env.local`:

```ini
STRIPE_WEBHOOK_SECRET=whsec_...
```

## Raw Body Handling

Stripe webhook verification requires the raw (unparsed) request body. The plugin reads the body via `request.text()` before Hono's body parser runs, so no special middleware configuration is needed.

## Production Setup

Set `STRIPE_WEBHOOK_SECRET` together with the other Stripe values, as [Cloudflare Workers: Secrets](../deployment/cloudflare.md#secrets) shows.

After deploying, send a test event from the Stripe Dashboard to verify the endpoint is reachable and the signature validates correctly.

## Recovering a Lost Update

Plan and limits follow the `subscription` table, so an organization keeps its old plan until an update arrives. If the database or Stripe's API fails while the API handles an event, the endpoint answers 400, and Stripe [sends the event again](https://docs.stripe.com/webhooks#automatic-retries), for up to three days in live mode. The first delivery that succeeds brings the row up to date. The API log has the ID of the event and the reason, after `Stripe webhook failed`. A wrong `STRIPE_WEBHOOK_SECRET` gets a 400 too, but the log has only Stripe's message about the signature.

If an organization still has the wrong plan, start from its subscription in Stripe. **Event deliveries** of the endpoint and the API log show what happened to its events. One with a 200 can have been [ignored](#events-handled). Fix the cause, then [resend](https://docs.stripe.com/webhooks#manual-retries) one of them. After a longer outage, do so for each subscription with failed events. It does not matter which event, because the API writes the current state. Stripe allows this for 15 days in the Dashboard and 30 days with its CLI. After that, change something harmless on the subscription, such as its metadata, which sends a new event.
