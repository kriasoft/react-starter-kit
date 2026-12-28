# Webhooks

The `@better-auth/stripe` plugin registers a webhook endpoint at `POST /api/auth/stripe/webhook` and handles signature verification, event parsing, and database updates automatically.

## Events Handled

| Stripe Event | Plugin Action |
| --- | --- |
| `checkout.session.completed` | Activates the subscription |
| `customer.subscription.created` | Records a new subscription |
| `customer.subscription.updated` | Syncs plan, billing interval, status, period dates, cancellation scheduling |
| `customer.subscription.deleted` | Marks the subscription as canceled |

Stripe can deliver events out of order, and the plugin writes what they say, so an older `customer.subscription.updated` could bring back the plan of a subscription that has ended. `keepSubscriptionsEnded()` in `apps/api/lib/end-subscription.ts` prevents that: once the database has a subscription as `canceled`, an event that gives the same one another status changes nothing.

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

Plan and limits follow the `subscription` table, which webhooks keep up to date after checkout. The one other update comes from [ending a subscription early](./checkout.md#ending-a-subscription-early). If the database fails while the plugin handles an event, the plugin logs the error but still answers 200, so Stripe does not retry. An organization can then keep an old plan: one that upgraded still cannot invite, or one that canceled still can.

Find the subscription in the Stripe Dashboard and [resend](https://docs.stripe.com/webhooks#manual-retries) its newest `customer.subscription.updated` or `customer.subscription.deleted` event. Not an older one: the plugin writes what these events say, not the current state. If there is neither, resend `checkout.session.completed`, for which the plugin fetches the current state. Resending `customer.subscription.created` does nothing after a checkout, which has already created the row.
