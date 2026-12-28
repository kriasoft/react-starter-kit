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

Events that are none of this app's business get a 200 and change nothing: for a deleted organization, for a customer that is no organization's, or for a new subscription without a price of [your plans](./plans.md#paid-plans). The same goes for a new one that is `incomplete` or `incomplete_expired`, because its first payment is due or has failed.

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

Plan and limits follow the `subscription` table, so an organization keeps its old plan until an update arrives. If the database or Stripe's API fails while the API handles an event, the endpoint answers 400, and Stripe [sends the event again](https://docs.stripe.com/webhooks#automatic-retries), for up to three days in live mode. The first delivery that succeeds brings the row up to date. The API log has the ID of the event and the reason, after `Stripe webhook failed`.

If the failure lasts longer than that, fix its cause, then [resend](https://docs.stripe.com/webhooks#manual-retries) one of the subscription's events [above](#events-handled). It does not matter which one, because the API writes the current state. Stripe allows this for 15 days in the Dashboard and 30 days with its CLI. After that, change something harmless on the subscription, such as its metadata, which sends a new event.
