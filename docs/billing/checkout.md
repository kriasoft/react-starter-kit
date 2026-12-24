---
outline: [2, 3]
---

# Checkout Flow

Upgrades and subscription management use Stripe's hosted pages – Stripe Checkout for new subscriptions and the Customer Portal for changes. No Stripe.js client dependency is needed.

## Upgrade Flow

Settings calls `useUpgradeSubscription({ userId, organizationId })` from `apps/app/lib/queries/billing.ts`, and starts the checkout with `upgrade.mutate("starter")` or `upgrade.mutate("pro")`. The hook bills that organization, or the user without one, and returns to the current page after payment or cancellation.

`auth.subscription.upgrade()` calls the Better Auth endpoint, which creates a Stripe Checkout session and redirects the browser. After payment, Stripe redirects back to `successUrl`. The subscription is activated asynchronously via [webhook](./webhooks).

For the Pro plan, if `STRIPE_PRO_ANNUAL_PRICE_ID` is configured, Stripe Checkout shows both monthly and annual options automatically.

## Customer Portal

Existing subscribers manage their subscription (cancel, change payment method, switch plans) through Stripe's hosted portal, which `useBillingPortal({ userId, organizationId })` opens. Better Auth returns errors instead of throwing them, so both hooks throw them for Settings to show.

Configure the portal appearance and allowed actions in the [Stripe Dashboard → Customer Portal settings](https://dashboard.stripe.com/settings/billing/portal).

## Authorization

The plugin's `authorizeReference` callback controls who can manage billing:

| Context                  | Who can upgrade/manage |
| ------------------------ | ---------------------- |
| Personal (no active org) | The user themselves    |
| Organization             | Org owner or admin     |

For organizations it uses `canManageOrgBilling()` from `apps/api/lib/plans.ts`, and so does the `canManage` flag of `billing.subscription`, so the UI offers only what the plugin allows.

## Billing UI

The `BillingCard` component in `apps/app/routes/(app)/settings.tsx` handles all billing states. Without Stripe configuration it renders nothing. Only callers with `canManage` get buttons, which are disabled during a redirect to Stripe and while the user switches or creates an organization.

| State | UI |
| --- | --- |
| Loading | Loading text |
| Access lost (403) | Says so, and points to the switcher in the header |
| Other error | Says that billing could not be loaded, never that there is no plan |
| Free plan | Upgrade buttons |
| Active/trialing | Plan name, status, renewal date, portal button |
| Canceling | The same with the date access ends, and who can restore the subscription |

Its description says whose subscription it is, because switching organizations changes the card in place. To members it says that only owners and admins can manage billing.

## Data Fetching

`billingQueryOptions()` reads the subscription through tRPC. [Query Modules](/frontend/state#query-modules) shows it and explains its key. Use the `billingQueryKey` prefix for bulk invalidation after subscription changes.
