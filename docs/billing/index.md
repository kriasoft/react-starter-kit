# Billing

Stripe subscriptions are integrated via the [`@better-auth/stripe`](https://www.better-auth.com/docs/plugins/stripe) plugin, so billing state lives alongside sessions and organizations in the same database.

Billing is **optional** – without the `STRIPE_*` environment variables the app works normally, plugin mutation endpoints return 404, the subscription query returns only `enabled: false`, and a production build has no link to the billing page. In development the link stays, and the page says how to set billing up. Configure all four required variables or none: a partial configuration throws when authentication initializes rather than silently disabling billing.

The marketing site's pricing page is static and lists the plans either way. If your app has no billing, remove `apps/site/pages/pricing.astro` and the links to it in `apps/site/layouts/BaseLayout.astro`.

## Setup

1. Choose what each plan includes, and [create its prices in Stripe](./plans.md#paid-plans).
2. Set the [environment variables](#environment-variables), and [forward webhooks](./webhooks.md#local-development) to your local server.
3. [Let the customer portal switch plans](./checkout.md#switching-plans), and choose what happens [when payments keep failing](./plans.md#which-plan-applies).
4. In a sandbox, subscribe, then switch to a more expensive plan, to a cheaper one and, if you offer it, to annual billing. Each time, compare the plan in the app with the amount and the invoice in Stripe.

Do not skip the last step: the app notices neither a price with the wrong amount or interval, nor missing prorations. Before you go live, repeat the Stripe settings in live mode, and [set up its webhook](./webhooks.md#stripe-dashboard-configuration).

## What's Included

| Feature | Implementation |
| --- | --- |
| Three-tier plans (Free / Starter / Pro) | Limits in `packages/shared/plans.ts`, paid plans in `apps/api/lib/stripe.ts` |
| Stripe hosted checkout | `auth.subscription.upgrade()` client method |
| Customer portal (cancel, change card, switch plan) | `auth.subscription.billingPortal()` |
| Switch between plans, and between monthly and annual, once [the portal allows it](./checkout.md#switching-plans) | `auth.subscription.upgrade()` |
| [End a canceled subscription early](./checkout.md#ending-a-subscription-early) | `billing.end` procedure |
| Organization billing | Explicit, authorized `referenceId` |
| Webhook-driven status sync | `apps/api/lib/subscription-sync.ts`, behind the plugin's endpoint |
| 14-day free trial on Pro, once per organization | `PRO_TRIAL_DAYS` in `packages/shared/plans.ts` |
| Annual price for Pro, optional | `annualDiscountPriceId` on Pro plan |

## Architecture

```text
┌─────────────┐     POST /api/auth/subscription/upgrade      ┌───────────────┐
│   Browser   │ ──────────────────────────────────────────→  │  API Worker   │
│    (app)    │                                              │    (Hono)     │
│             │  ←── Checkout URL (JSON)                     │               │
│             │──→ Stripe Checkout (hosted)                  │  Better Auth  │
│             │                                              │  + stripe()   │
│             │    POST /api/auth/stripe/webhook             │  plugin       │
│             │                              Stripe ────────→│  webhook ──→  │
│             │                                              │  update DB    │
│             │    GET  /api/trpc/billing.subscription       │               │
│             │ ──────────────────────────────────────────→  │  tRPC router  │
└─────────────┘  ←── subscription data (TanStack Query)      └───────────────┘
```

1. User clicks **Upgrade** – auth client calls `auth.subscription.upgrade()`
2. Plugin creates a Stripe Checkout session – the page opens its URL, once the API has [checked it](./checkout.md#one-subscription-per-organization)
3. User completes payment – Stripe returns the browser through `/api/auth/subscription/success`, and sends a webhook to `/api/auth/stripe/webhook`
4. Whichever arrives first activates the subscription in the `subscription` table, and later [webhooks](./webhooks.md) keep it in sync
5. The billing page reads the new state via tRPC + TanStack Query

Mutations (upgrade, portal) go through the auth client because the plugin handles Stripe API calls, session validation, and org authorization internally. [Ending a subscription early](./checkout.md#ending-a-subscription-early) is the API's own tRPC procedure, `billing.end`. Reads go through tRPC to benefit from TanStack Query caching and org-aware cache keys.

## Billing Reference

Only organizations have subscriptions ([ADR-0013](../adr/0013-every-user-has-an-organization.md)). The billing page takes the organization from `useTenantScope()`, and sends it to Stripe mutations as `referenceId` with `customerType: "organization"`, and to the tRPC procedures as `organizationId`. The API refuses a subscription request of any other customer type, with which the plugin would bill a user. An organization gets its Stripe customer at its first checkout, and the API [refuses a second subscription](./checkout.md#one-subscription-per-organization).

> [!WARNING]
> The app cannot show or manage subscriptions whose `referenceId` is a user ID. Stripe can still charge for them.

Authorization is enforced in two places:

- **Stripe mutations** – the plugin's `authorizeReference` callback verifies the organization against current owner/admin membership.
- **The tRPC procedures** – `authorizeReference` never runs for `billing.subscription` and `billing.end`, which this project owns. Each is an `organizationProcedure`, which checks membership first and throws `FORBIDDEN` otherwise. The ID comes from the client, so without that check anyone could read any organization's plan. `billing.end` also requires an owner or admin.

The response carries `canManage`, a boolean derived from the caller's role; the role itself is not returned. Members see the plan with `canManage: false`. Only an owner or admin sees the upgrade, switch, portal and end buttons, because those are the callers the API accepts.

The billing query key holds the user ID and the same `organizationId` the request sends. [Query Modules](../frontend/state.md#query-modules) explains why.

## Plans

Three tiers. The member counts are configuration, returned by the API as `limits` and [enforced when inviting and accepting](./plans.md#member-limit):

| Plan    | Members | Trial   | Price ID env var              |
| ------- | ------- | ------- | ----------------------------- |
| Free    | 2       | –       | –                             |
| Starter | 5       | –       | `STRIPE_STARTER_PRICE_ID`     |
| Pro     | 50      | 14 days | `STRIPE_PRO_MONTHLY_PRICE_ID` |

See [Plans & Pricing](./plans.md) for configuration details.

## Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | For billing | Stripe secret key (`sk_test_...` / `sk_live_...`) |
| `STRIPE_WEBHOOK_SECRET` | For billing | Webhook signing secret (`whsec_...`) |
| `STRIPE_STARTER_PRICE_ID` | For billing | Stripe price ID for the Starter plan, monthly (`price_...`) |
| `STRIPE_PRO_MONTHLY_PRICE_ID` | For billing | Stripe price ID for the Pro plan, monthly (`price_...`) |
| `STRIPE_PRO_ANNUAL_PRICE_ID` | Optional | Stripe price ID for the Pro plan, annual (`price_...`) |

Set in `.env.local` for development, Cloudflare secrets for staging/production. See [Environment Variables](../getting-started/environment-variables.md).

## File Map

| Layer | Files |
| --- | --- |
| Schema | `packages/db/schema/subscription.ts`, `stripeCustomerId` on the organization table (the plugin also declares it on `user`) |
| Shared | `packages/shared/plans.ts` (limits and the trial) |
| Server | `apps/api/lib/plans.ts` (entitlement), `apps/api/lib/stripe.ts` (paid plans, the plugin and the checkout rules), `apps/api/lib/subscription-sync.ts` (webhooks, and limits on the plugin's own writes), `apps/api/lib/end-subscription.ts` (ending early), `apps/api/lib/organization-hooks.ts` (billing when an organization is deleted) |
| Router | `apps/api/routers/billing.ts` |
| Client | `stripeClient` in `apps/app/lib/auth.ts`, `apps/app/lib/queries/billing.ts` |
| UI | Billing card in `apps/app/routes/(app)/$organizationSlug/settings/billing.tsx`, `apps/app/components/end-subscription.tsx`, pricing page in `apps/site/pages/pricing.astro` |
