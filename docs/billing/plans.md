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

With two paid plans, also turn on **Switch plan** in the [customer portal](./checkout.md#customer-portal), which is off by default. Without it, an organization on Starter cannot move to Pro when it reaches its member limit.

> [!NOTE]
> Use Stripe **test mode** during development. The price IDs are different between test and live modes.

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
| `incomplete`, `incomplete_expired`, `canceled` | Free. The subscription is ignored |

If there are several subscriptions, the first status in this table wins, then the newest subscription. The function reads only the database, whether or not Stripe is configured.

> [!WARNING]
> The grace period ends when Stripe gives up. In its [settings for failed payments](https://dashboard.stripe.com/settings/billing/automatic), choose to cancel the subscription or mark it as unpaid. If it is left past due, the organization keeps the plan without paying.

The `billing.subscription` tRPC procedure returns that plan with its limits, the `subscription` with its dates, and the `offers`: the paid plans the caller can check out, with their limits and trial. There are none next to a subscription, or for members who cannot manage billing.

Without Stripe configuration, it returns only `enabled: false`. Non-members get `FORBIDDEN` either way, because membership is checked first.

## Member Limit

With Stripe configured, `apps/api/lib/invitations.ts` enforces `members`:

- An invite is refused once members and usable pending invitations fill the plan. A resend needs no second place, so it works at the limit, but not over it. Renewing an expired invitation needs a free place.
- Accepting is refused once members fill the plan. The invitation stays pending.

Both answer 403 with the code `ORGANIZATION_MEMBERSHIP_LIMIT_REACHED`. After a downgrade everyone keeps access, but nobody can be added until there is room. The Members page shows the usage, and at the limit replaces the invite form with the reason and a link to Billing. See [ADR-0019](../adr/0019-member-limits.md).

Without Stripe, plans do not apply, or every organization would be stuck on the free one. Better Auth's `membershipLimit`, set to `MAX_MEMBERS` (100), is then the only limit on members. A limit of your own needs the same condition: check `getStripeConfig()` first.

To keep Stripe without the member limit, change both `enforceMemberLimit` in `apps/api/lib/auth.ts` and `useMemberLimit()` in `apps/app/lib/queries/billing.ts`, and remove the member counts from the billing page.

> [!WARNING]
> The limit controls who can join, not who can use the app. An organization that fills Pro during its free trial and then cancels keeps everyone on Free. If you charge by team size, also decide what an organization over its limit can still do.

Turning on billing for a live app puts every organization on Free. Nobody loses access, but owners cannot invite, and invitations already sent cannot be accepted until the organization upgrades.

## Adding or Modifying Plans

1. **Limits** – edit `planLimits` in `apps/api/lib/plans.ts`. No plan can include more than `MAX_MEMBERS`, which the Members page loads at once: paginate it before raising that far
2. **Stripe** – add the product and price in the Stripe Dashboard
3. **Price ID** – add a `STRIPE_*_PRICE_ID` to `envSchema` in `apps/api/lib/env.ts`, to `.env.local` and to the Cloudflare secrets
4. **Offer it** – in `apps/api/lib/stripe.ts`, add the variable to `StripeEnv` and to the required ones in `getStripeConfig()`, and the plan to its `plans`
5. **Placeholders** – add a made-up price wherever billing is turned on without Stripe: `apps/api/scripts/print-auth-schema.ts`, `apps/api/routers/billing.test.ts`, and `invitations.test.ts`, `organization-billing.test.ts` and `organization-hooks.test.ts` in `apps/api/lib/`. Add an empty one to `apps/app/playwright.config.ts`, which turns billing off

The billing page then offers the plan, with its member limit and trial. Tests that list the plans need the new one as well.

Keep the name of a plan that has subscribers, or migrate their `subscription` rows with it: the rows store the name, and `findOrganizationPlan()` throws on one that `planLimits` does not have.
