---
outline: [2, 3]
---

# Plans & Pricing

What each plan includes is defined in `apps/api/lib/plans.ts`, and the paid plans, with their prices and trials, in `apps/api/lib/stripe.ts`. Checkout and the billing page both use that list.

## Plan Limits

```ts
// apps/api/lib/plans.ts
export const planLimits = {
  free: { members: 1 },
  starter: { members: 5 },
  pro: { members: 50 },
} satisfies Record<string, { members: number }>;
```

To add a limit, add it to the type and to every plan. It is then part of the `billing.subscription` response. The billing page shows only `members`, so add the new one there too.

## Paid Plans

`getStripeConfig()` turns billing off when all four required Stripe variables are unset, and rejects partial configuration. With all four set, it returns the credentials and these plans:

```ts
// apps/api/lib/stripe.ts – getStripeConfig() (excerpt)
const plans: PaidPlan[] = [
  { name: "starter", priceId: starterPriceId, limits: planLimits.starter },
  {
    name: "pro",
    priceId: proPriceId,
    annualDiscountPriceId: env.STRIPE_PRO_ANNUAL_PRICE_ID,
    limits: planLimits.pro,
    freeTrial: { days: 14 },
  },
];
```

`stripePlugin()` in the same file passes them to Better Auth, and `billing.subscription` turns them into the offers on the billing page, trial included.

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

Members get an answer whether or not Stripe is configured. When Stripe is disabled, the query returns only `enabled: false`, and the billing page has no controls. When Stripe is enabled but no subscription exists, it returns the free plan with its limits. Non-members get `FORBIDDEN` in both cases, because membership is checked before billing is consulted.

::: warning

Nothing in the starter enforces the member limit: [invitations](/auth/organizations#invitations) can be sent and accepted beyond it. Better Auth's own `membershipLimit`, 100 by default, is independent of the plan.

:::

## Adding or Modifying Plans

1. **Limits** – edit `planLimits` in `apps/api/lib/plans.ts`
2. **Stripe** – add the product and price in the Stripe Dashboard
3. **Price ID** – add a `STRIPE_*_PRICE_ID` to `envSchema` in `apps/api/lib/env.ts`, to `.env.local` and to the Cloudflare secrets
4. **Offer it** – in `apps/api/lib/stripe.ts`, add the variable to `StripeEnv` and to the required ones in `getStripeConfig()`, and the plan to its `plans`
5. **Placeholders** – add a made-up price wherever billing is turned on without Stripe: `apps/api/scripts/print-auth-schema.ts`, `apps/api/routers/billing.test.ts` and `apps/api/lib/organization-billing.test.ts`

The billing page then offers the plan, with its member limit and trial. Tests that list the plans need the new one as well.

Keep the name of a plan that has subscribers, or migrate their `subscription` rows with it: the rows store the name, and `findOrganizationPlan()` throws on one that `planLimits` does not have.
