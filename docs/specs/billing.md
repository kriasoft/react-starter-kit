# Stripe Billing Integration

## Overview

Stripe billing via `@better-auth/stripe` plugin. Billing is tightly coupled with auth – customer lifecycle, subscription state, and webhook handling are managed by the same system that manages sessions and organizations.

**Non-goals:** Usage-based billing, metered pricing, one-time payments, invoicing, Stripe Elements/embedded checkout, tax calculation, multi-currency. These can be added incrementally.

## Decision Rationale

**Better Auth plugin over raw Stripe SDK:** RSK already uses Better Auth for auth, organizations, and sessions. The plugin handles customer sync, subscription lifecycle, webhook verification, and org-level billing – eliminating significant glue code.

**Hosted Checkout over embedded Elements:** Stripe Checkout is PCI-compliant out of the box, requires no `@stripe/stripe-js` client dependency, and handles payment method selection, 3D Secure, and receipts. The upgrade path to embedded Elements exists but isn't needed initially.

**A grace period for failed payments:** `past_due` keeps the plan, because Stripe is still retrying and an expired card should not cost a team its access at once. It ends with `unpaid` or `canceled`.

**No prices on the page:** a copy could differ from Stripe's, and fetching them adds latency and a failure mode. Checkout shows them.

**Organizations only:** users are never billed, so `createCustomerOnSignUp` is off and an organization gets its Stripe customer at its first checkout. See [ADR-0013](/adr/0013-every-user-has-an-organization).

**tRPC for reads, Better Auth client for mutations:** Subscription queries benefit from TanStack Query caching, batching, and stale-while-revalidate. The two mutations the app owns – upgrade and portal – go through the auth client because the plugin handles Stripe API calls, session validation, and org authorization internally. Cancellation happens inside the hosted portal. The plugin's `/subscription/cancel` is turned off, because it can delete the row of a subscription that still exists, or of a used trial.

**Asking Stripe before each checkout:** the plugin overlooks subscriptions that are neither active nor trialing, and the database can lag behind Stripe. See [One Subscription per Organization](/billing/checkout#one-subscription-per-organization).

## Architecture

[Billing](/billing/#architecture) shows the request flow, [how requests name the organization and who is authorized](/billing/#billing-reference), and the [files](/billing/#file-map).

## Database Schema

The plugin uses `stripeCustomerId` on the `organization` table and a `subscription` table. It also declares the column on `user`, which stays empty. The plugin manages the subscription table – no manual inserts/updates needed.

Schema must match plugin expectations. After auth config changes, update the schema in `packages/db/schema/` and run `bun db:generate` to create migrations.

## Plan Configuration

`planLimits` in `apps/api/lib/plans.ts` says what each plan includes. `getStripeConfig()` in `apps/api/lib/stripe.ts` lists the paid plans once, for both the plugin and the offers on the billing page. Price IDs come from environment variables (`STRIPE_*_PRICE_ID`).

Config-as-code is the simplest correct approach – plans rarely change and this makes them testable and version-controlled.

**Escape hatch:** The plugin accepts `plans: () => StripePlan[]` for dynamic plans. Switch to this only when a real use case requires runtime plan management (e.g., admin dashboard for plan CRUD).

**Limits enforcement:** Use `findOrganizationPlan()` on the server, see [Plans & Pricing](/billing/plans#how-limits-are-exposed). The `limits` in the `billing.subscription` response are for display.

## Environment Variables

| Variable                     | Prefix   |
| ---------------------------- | -------- |
| `STRIPE_SECRET_KEY`          | `sk_`    |
| `STRIPE_WEBHOOK_SECRET`      | `whsec_` |
| `STRIPE_STARTER_PRICE_ID`    | `price_` |
| `STRIPE_PRO_PRICE_ID`        | `price_` |
| `STRIPE_PRO_ANNUAL_PRICE_ID` | `price_` |

Set in `.env.local` (local development), Cloudflare secrets (staging/production).

## Webhook Setup

The plugin registers `POST /api/auth/stripe/webhook` automatically. It handles:

- `checkout.session.completed` – activates subscription
- `customer.subscription.created` – records new subscription
- `customer.subscription.updated` – syncs status, cancellation scheduling
- `customer.subscription.deleted` – marks subscription canceled

### Stripe Dashboard Configuration

```
Endpoint URL: https://<domain>/api/auth/stripe/webhook
Events:
  - checkout.session.completed
  - customer.subscription.created
  - customer.subscription.updated
  - customer.subscription.deleted
```

### Local Development

```bash
stripe listen --forward-to localhost:5173/api/auth/stripe/webhook
# Copy the whsec_... signing secret to .env.local
```

### Raw Body Requirement

Stripe webhook verification requires the raw request body. The plugin handles this via `request.text()` – no special Hono middleware needed.

## Testing

The plugin tests its own internals (webhooks, checkout, subscription lifecycle, authorization). App tests cover the seams we own:

- **Router** (`apps/api/routers/billing.test.ts`) – membership and `canManage` per role, and the response with billing off, without a subscription and with one
- **Entitlement** (`apps/api/lib/plans.test.ts`) – the plan in each status, which subscription wins, and what counts as a used trial
- **Stripe endpoints** (`apps/api/lib/organization-billing.test.ts`) – who and what can be billed, and when a checkout is refused
- **Query** (`apps/app/lib/queries/billing.test.ts`) – separate cache entries per user and organization, lost access, bulk invalidation
- **Page** (`apps/app/components/billing.test.tsx`) – what it says and offers in each status, to managers and members, and after a refused checkout
- **Scope** (`apps/app/components/organization/organization-scope.test.tsx`) – the billing card when the user, the organization or access to it changes

Checkout tests call the real endpoint with a stubbed Stripe client. Webhooks have no app tests; check them with `stripe listen` during development.
