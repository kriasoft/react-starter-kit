# Plans & Pricing

`packages/shared/plans.ts`, shared by the API and the marketing site, defines what each plan includes and the length of the Pro trial. `apps/api/lib/stripe.ts` defines which plans are for sale, with their price IDs. The amounts are only in Stripe.

## Plan Limits

```ts
// packages/shared/plans.ts
export const planLimits = {
  free: { members: 2 },
  starter: { members: 5 },
  pro: { members: 50 },
} satisfies Record<Lowercase<string>, { members: number }>;
```

To add a limit, add it to the type and to every plan. It is then part of the `billing.subscription` response. The billing and pricing pages show only `members`, so add the new one to both.

## Paid Plans

`getStripeConfig()` in `apps/api/lib/stripe.ts` returns the paid plans, or nothing while [billing is off](./index.md). Checkout and the billing page both use its list. Free is not in it: an organization is on Free when no subscription [entitles it to more](#which-plan-applies).

In the [Stripe Dashboard](https://dashboard.stripe.com/products), create a product with a monthly price for each paid plan, and copy the price IDs to their [environment variables](./index.md#environment-variables). The optional annual price is a second, yearly price of the Pro product. Test and live mode have different price IDs.

Then [let the customer portal switch plans](./checkout.md#switching-plans), which is off by default. Without it, an organization on Starter cannot move to Pro when it reaches its member limit.

## Which Plan Applies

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

The `billing.subscription` tRPC procedure returns that plan with its limits, the `subscription` with its dates, and the `offers`: the paid plans the caller can check out or, with a subscription, [switch to](./checkout.md#switching-plans), with their limits, billing intervals and trial, and whether they include fewer members than there are. There are none for members who cannot manage billing.

Without Stripe configuration, it returns only `enabled: false`. Non-members get `FORBIDDEN` either way, because membership is checked first.

## Member Limit

With Stripe configured, `apps/api/lib/invitations.ts` enforces `members`:

- An invite is refused once members and usable pending invitations fill the plan. A resend needs no second place, so it works at the limit, but not over it. Renewing an expired invitation needs a free place.
- Accepting is refused once members fill the plan. The invitation stays pending.

Both answer 403: an invite with the code `NO_FREE_PLACES` and the `limit`, accepting with `ORGANIZATION_MEMBERSHIP_LIMIT_REACHED`, which names no limit, because the plan is not the recipient's to know. After a downgrade everyone keeps access, but nobody can be added until there is room. The Members page shows the usage, and at the limit replaces the invite form with the reason and a link to Billing. See [ADR-0019](../adr/0019-member-limits.md).

Without Stripe, plans do not apply, or every organization would be stuck on the free one. Better Auth's `membershipLimit`, set to `MAX_MEMBERS` (100), is then the only limit on members. A limit of your own needs the same condition: check `getStripeConfig()` first.

To keep Stripe without the member limit, change both `enforcePlanLimits` in `apps/api/lib/auth.ts` and `useMemberLimit()` in `apps/app/lib/queries/billing.ts`, and remove what the billing and pricing pages say about the limit.

> [!WARNING]
> The limit controls who can join, not who can use the app. An organization that fills Pro during its free trial and then cancels keeps everyone on Free. If you charge by team size, also decide what an organization over its limit can still do.

Turning on billing for a live app puts every organization on Free. Nobody loses access, but one with two or more members cannot add anyone, not even through invitations already sent, until it upgrades.

## Adding or Modifying Plans

1. **Limits** – edit `planLimits` in `packages/shared/plans.ts`. No plan can include more than `MAX_MEMBERS`, which the Members page loads at once: paginate it before raising that far
2. **Stripe** – add the product and price in the Stripe Dashboard
3. **Price ID** – add a `STRIPE_*_PRICE_ID` wherever `git grep STRIPE_STARTER_PRICE_ID` finds one, and to `.env.local` and the Cloudflare secrets. Tests and scripts that turn billing on need a made-up price, and `apps/app/playwright.config.ts`, which turns it off, an empty one
4. **Offer it** – in `getStripeConfig()`, make the variable required and add the plan to `plans`
5. **Let the portal switch to it** – add the price to [**Switch plan**](./checkout.md#switching-plans)
6. **Pricing page** – describe the plan in `apps/site/pages/pricing.astro`, which `bun typecheck` requires for every plan

The billing page then offers the plan, with its member limit and trial. Tests that list the plans need the new one as well.

To give a plan an annual price, set its `annualDiscountPriceId`, as Pro does, and add the price to **Switch plan** too. The billing page then offers both intervals.

### Renaming or Retiring a Plan

`subscription` rows store the plan's key in `planLimits`, and `findOrganizationPlan()` throws on one that is not there. So with subscribers on a plan:

- **To rename it**, keep the key, and change only what people see: `formatPlan()` in `apps/app/lib/queries/billing.ts`, which capitalizes the key, the pricing page and the product in Stripe. To change the key too, migrate the rows.
- **To stop selling it**, remove it from `plans` in `getStripeConfig()` and from the portal's **Switch plan**, but keep it in `planLimits` until nobody is on it. The pricing page lists every plan in `planLimits`, so leave it out there.
