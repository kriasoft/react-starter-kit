---
outline: [2, 3]
---

# Plans & Pricing

Plan limits are defined once in `apps/api/lib/plans.ts` and referenced by the auth plugin config (plan definitions) and the tRPC billing router (query responses).

## Plan Limits

```ts
// apps/api/lib/plans.ts
export const planLimits = {
  free: { members: 1 },
  starter: { members: 5 },
  pro: { members: 50 },
} as const;
```

This is the single source of truth for what each plan includes. Add new limit fields here – they'll automatically flow to both the auth plugin and tRPC responses.

## Auth Plugin Configuration

`stripePlugin()` leaves billing disabled when all four required Stripe variables are unset and rejects partial configuration. With all four set, it registers these plans under `subscription.plans`:

```ts
// apps/api/lib/auth.ts – `subscription.plans` (excerpt)
plans: [
  { name: "starter", priceId: starterPriceId, limits: planLimits.starter },
  {
    name: "pro",
    priceId: proPriceId,
    annualDiscountPriceId: env.STRIPE_PRO_ANNUAL_PRICE_ID,
    limits: planLimits.pro,
    freeTrial: { days: PRO_TRIAL_DAYS },
  },
],
```

The complete configuration, including `authorizeReference` and `organization.enabled`, is in `apps/api/lib/auth.ts`.

The free tier has no Stripe plan. An organization without a subscription that entitles it to a paid plan has the free limits, see [below](#how-limits-are-exposed).

## Stripe Dashboard Setup

For each paid plan, create a **Product** and **Price** in the [Stripe Dashboard](https://dashboard.stripe.com/products):

1. Create a product (e.g., "Starter Plan")
2. Add a recurring price (e.g., $9/month)
3. Copy the price ID (`price_...`) to the corresponding environment variable

| Plan          | Environment variable         | Product example           |
| ------------- | ---------------------------- | ------------------------- |
| Starter       | `STRIPE_STARTER_PRICE_ID`    | "Starter Plan" – $9/month |
| Pro (monthly) | `STRIPE_PRO_PRICE_ID`        | "Pro Plan" – $29/month    |
| Pro (annual)  | `STRIPE_PRO_ANNUAL_PRICE_ID` | "Pro Plan" – $290/year    |

::: info

Use Stripe **test mode** during development. The price IDs are different between test and live modes.

:::

## How Limits Are Exposed

`findOrganizationPlan(db, organizationId)` in `apps/api/lib/plans.ts` decides which plan an organization is entitled to. Use it wherever you enforce a limit, so that enforcement agrees with the billing page:

```ts
const { plan } = await findOrganizationPlan(db, organizationId);
const { members } = planLimits[plan];
```

| Subscription status | Plan |
| --- | --- |
| `active`, `trialing` | Its own |
| `past_due` | Its own, because Stripe is still retrying the payment |
| `unpaid`, `paused` | Free. The subscription is returned as well, since it still has to be settled |
| `incomplete`, `incomplete_expired`, `canceled` | Free |

If there are several subscriptions, the first status in this table wins, then the newest subscription. The function reads only the database, whether or not Stripe is configured.

::: warning

The grace period ends when Stripe gives up. In its [settings for failed payments](https://dashboard.stripe.com/settings/billing/automatic), choose to cancel the subscription or mark it as unpaid. If it is left past due, the organization keeps the plan without paying.

:::

The `billing.subscription` tRPC procedure returns that plan with its limits, the `subscription` with its dates, and the `offers`: the paid plans the caller can check out, with their limits and trial. There are none next to a subscription, or for members who cannot manage billing.

Members get an answer whether or not Stripe is configured. When Stripe is disabled, the query returns `enabled: false`, free limits and `canManage: false`, and the billing page has no controls. When Stripe is enabled but no subscription exists, it returns `enabled: true` with the same free limits. Non-members get `FORBIDDEN` in both cases, because membership is checked before billing is consulted. Enforce limits in application logic – tRPC middleware for server-side checks, UI guards for client-side gating.

::: warning

Nothing in the starter enforces the member limit: [invitations](/auth/organizations#invitations) can be sent and accepted beyond it. Better Auth's own `membershipLimit`, 100 by default, is independent of the plan.

:::

## Adding or Modifying Plans

1. **Update limits** – edit `planLimits` in `apps/api/lib/plans.ts`
2. **Update auth config** – add/edit the plan entry in `apps/api/lib/auth.ts`
3. **Create Stripe product** – add the product and price in the Stripe Dashboard
4. **Set env var** – add the new `STRIPE_*_PRICE_ID` to `.env.local` and Cloudflare secrets, and to `envSchema` (`apps/api/lib/env.ts`) and `AuthEnv` (`apps/api/lib/auth.ts`), or the API never sees it
5. **Offer it** – add the plan to `offers` in `apps/api/routers/billing.ts`

Require the new price in both checks that billing is configured, `stripePlugin()` in `apps/api/lib/auth.ts` and `enabled` in `apps/api/routers/billing.ts`. Otherwise a missing one fails only when someone clicks **Upgrade**.

Keep the name of a plan that has subscribers, or migrate their `subscription` rows with it: the rows store the name, and `findOrganizationPlan()` throws on one that `planLimits` does not have.
