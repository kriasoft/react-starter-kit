# Checkout Flow

Upgrades and subscription management use Stripe's hosted pages – Stripe Checkout for new subscriptions and the Customer Portal for changes. Only [ending a subscription early](#ending-a-subscription-early) happens in the app itself. No Stripe.js client dependency is needed.

## Upgrade Flow

The billing page, `/<slug>/settings/billing`, calls `useUpgradeSubscription({ userId, organizationId })` from `apps/app/lib/queries/billing.ts`, and starts the checkout with `upgrade.mutate({ plan: "pro", interval: "month" }, { onSuccess })`. The hook bills that organization and returns to the current page after payment or cancellation.

`auth.subscription.upgrade()` calls the Better Auth endpoint, which creates a Stripe Checkout session. The page's `openStripe()` opens it, unless the user has left for another page or organization by then. After payment, Stripe returns through `/subscription/success`, which activates the subscription and redirects to `successUrl`. If that fails, the [webhook](./webhooks.md) activates it. Until it has arrived and the page asks again, the page shows the Free plan, and an upgrade is refused.

Each checkout is for one price. With `STRIPE_PRO_ANNUAL_PRICE_ID` set, the page offers Pro with monthly or annual billing, and `interval: "year"` requests the annual price.

## Switching Plans

Next to an active or trialing subscription, the page offers the other plan and, for Pro with an annual price, the other interval. For these, the same hook has the plugin open the customer portal on a page that shows the new price and what is due, and changes nothing until the customer confirms. See [ADR-0026](../adr/0026-portal-confirms-plan-switches.md) for the reasons.

This needs the portal to allow the change. In the [Customer Portal settings](https://dashboard.stripe.com/settings/billing/portal), separately for each sandbox and live mode:

1. Turn on **Switch plan**, which is [off by default](https://docs.stripe.com/customer-management/configure-portal), and add every price of your plans: Starter, Pro and, if you have it, Pro annual. The portal takes only one price per product and interval.
2. Turn on **Prorate subscription updates**, also off by default, and invoice prorations immediately. Without it, a paid subscription that switches to a more expensive plan with the same interval pays nothing more until the next renewal, and one to a cheaper plan gets no credit.
3. Leave **Manage downgrades** at updating immediately. If they wait for the end of the period instead, the plan stays until then, and the page says that a change is scheduled.

If the portal does not allow the change, the customer reads that Stripe could not open the plan and that their plan has not changed. The API answers `400 STRIPE_UPGRADE_FAILED`, and its log has the reason, after `Stripe upgrade failed:`.

- **During a trial** – by default, a switch [ends the trial and is invoiced at once](https://docs.stripe.com/customer-management), which the page warns about. To continue the trial, set `features.subscription_update.trial_update_behavior` to `continue_trial` through Stripe's API. Neither starts a new trial.
- **With a cancellation or another change scheduled** – the page offers no switch until the cancellation or change is undone, or the change has taken effect. Customers can always undo a cancellation in the portal, but a change only if the portal schedules downgrades. Otherwise, undo the change in the Stripe Dashboard.
- **To a plan with fewer members than there are** – the page says first that everyone stays, but nobody can join until there is room ([ADR-0019](../adr/0019-member-limits.md)). A switch started in the portal itself comes without this notice.

Back from Stripe, the page can still show the old plan, with its switches, until the [webhook](./webhooks.md) has arrived. It asks a few more times after it loads, and whenever the tab becomes visible again.

## One Subscription per Organization

The Stripe plugin looks only for `active` and `trialing` subscriptions, so it would open a checkout for a second one while the first is, for example, `past_due`. `settleCheckout()` in `apps/api/lib/stripe.ts` prevents that. It runs each time the plugin has created a checkout, before anyone gets its URL:

1. It refuses with `409 CHECKOUT_CONFLICT` unless this is the newest open checkout of the organization's Stripe customer.
2. It expires the organization's other open checkouts, which could otherwise be paid as well. Clicking **Upgrade** again after abandoning a checkout therefore opens a new one.
3. It asks Stripe for the organization's subscriptions, and refuses with `409 SUBSCRIPTION_EXISTS` unless all of them are `canceled` or `incomplete_expired`. It takes the status from Stripe, not from the database, because a webhook can be late or lost. Subscriptions to other products count too, if they are for the same Stripe customer.

So of several upgrade requests at the same moment, at most one leaves a checkout that can be paid. After `CHECKOUT_CONFLICT`, trying again replaces the other checkout, unless it has been paid. A request that fails halfway blocks nothing: nobody has the URL of its checkout. Only a subscription that is `incomplete` in Stripe makes everyone wait, until its first payment succeeds or [expires after 23 hours](https://docs.stripe.com/billing/subscriptions/overview#subscription-statuses). [ADR-0033](../adr/0033-settle-checkouts-after-creation.md) has the reasons.

[Switching](#switching-plans) an active or trialing subscription opens no checkout, so it is not affected. A request that names a subscription in any other status by `subscriptionId` is refused with `400 SUBSCRIPTION_NOT_ACTIVE`.

> [!WARNING]
> Leave Stripe's setting to [limit customers to one subscription](https://docs.stripe.com/payments/checkout/limit-subscriptions) off. It can also go by email address, and then whoever pays for one organization could not use the same address to pay for another.

## Customer Portal

Existing subscribers manage their subscription (cancel, change payment method, pay invoices, and switch plans) through Stripe's hosted portal. `useBillingPortal({ userId, organizationId })` gets its URL, and the page opens it with `openStripe()`, as for a checkout. Better Auth returns errors instead of throwing them, so both hooks throw them for the page to show.

Configure the portal appearance and allowed actions in the [Stripe Dashboard → Customer Portal settings](https://dashboard.stripe.com/settings/billing/portal), separately for each sandbox and live mode:

- Turn on **Switch plan** and prorations, as [above](#switching-plans).
- Keep **Payment methods**, **Invoice history visible** and **Cancel subscription** on, as they are by default. The billing page sends people to the portal for them.
- Keep **Pause subscriptions** off. A pause requested in the portal [starts when the billing period ends](https://docs.stripe.com/customer-management/pause-subscriptions), and until then the billing page says only that a change is scheduled, and offers no switch. Once the pause has started, the page shows it and the limits of the Free plan apply.

## Ending a Subscription Early

A subscription canceled in the portal keeps its plan until the last paid day, unless an owner or admin ends it sooner with **End subscription now** in Billing. The plan's benefits then stop at once, and it cannot be undone. Nothing is deleted. [ADR-0027](../adr/0027-end-subscription-early.md) lists what has to be settled, and why.

The page offers it if, in the database, the subscription is `active`, has no schedule, and ends with its current period.

The page calls `billing.end` with the Stripe subscription ID and the end date it showed. `apps/api/lib/end-subscription.ts` then asks Stripe, and refuses if the date has changed or anything is not settled there. Once Stripe confirms the end, the API writes it to the database without waiting for the [webhook](./webhooks.md). Repeating the request is safe.

The cancellation creates no refund, credit or final invoice (`prorate: false`, `invoice_now: false`). That is the kit's default. Adapt it, and the text of the dialog, to your product's terms and legal duties.

## Deleting an Organization

A live subscription blocks the [deletion of its organization](../auth/organizations.md#deleting): one that is `active`, `trialing`, `past_due`, `unpaid` or `paused`. While billing is on, so does one that is `incomplete`, with `400 SUBSCRIPTION_PAYMENT_PENDING`: Billing does not show it, but its first payment can still succeed. A subscription canceled for the end of its period is live until then, unless it is [ended early](#ending-a-subscription-early).

The API first expires open checkouts, so that nobody can pay for an organization that is gone. Then the plugin asks Stripe, so a stale row in the database does not block the deletion. While billing is off, the API goes by the database, because Stripe goes on charging. The same applies to organizations that go with a [deleted account](../auth/index.md#deleting-an-account). [ADR-0018](../adr/0018-organization-deletion.md) lists the rare cases that can still charge.

## Authorization

Only an organization's owners and admins can upgrade, manage or end its subscription. The plugin's `authorizeReference` callback and `billing.end` enforce it with `canManageOrgBilling()` from `apps/api/lib/membership.ts`. `billing.subscription` derives its `canManage` flag the same way, so the UI offers only what the API allows.

## Billing UI

The `BillingCard` component in `apps/app/routes/(app)/$organizationSlug/settings/billing.tsx` handles all billing states. Without Stripe configuration, the page says that [billing is not set up](./index.md) instead. Only callers with `canManage` get buttons, which do nothing more while the browser is on its way to Stripe.

| State | UI |
| --- | --- |
| Loading | Loading text |
| Access lost (403) | Says so, and points to the switcher in the sidebar |
| Other error | Says that billing could not be loaded, never that there is no plan |
| No subscription: none yet, `incomplete`, `incomplete_expired` or `canceled` | Free plan, and what each paid plan includes, with an upgrade button for each price. The Pro trial is mentioned only if the organization has not had one |
| `active` | The date it renews, and the plan and interval it can switch to |
| `trialing` | The date the trial ends and the paid subscription starts, the same switches, and a warning that switching can end the trial |
| Either, with a cancellation scheduled | The date it ends, and who can keep it. No switches. The renewal or the end of the trial only if it comes first |
| Either, with a change scheduled | A note about the change, and who can check it. No switches, and no renewal date, because the change can come with the renewal |
| Can be [ended early](#ending-a-subscription-early) | Also **End subscription now**, which asks for confirmation. A refusal shows its reason; after any other failure, the dialog offers to try again |
| Just ended early | That the subscription has ended, and the same as without one |
| `past_due` | That the payment failed. The plan stays while Stripe retries |
| `unpaid`, `paused` | That the limits of the Free plan apply, and how to get the plan back |
| Upgrade refused, as there is a subscription | The reason, after loading the billing again. Until that shows the subscription, the portal button replaces the offers |
| Stripe refused, for example because the portal does not allow the switch | That Stripe could not open the plan, and that the plan has not changed |

Next to a subscription, the page shows whether billing is monthly or annual, and always has the portal button. Members are told to ask an owner or admin instead. The page shows no prices, because a copy of them could differ from Stripe's; Checkout and the portal show them.

## Data Fetching

`billingQueryOptions()` reads the subscription through tRPC. [Query Modules](../frontend/state.md#query-modules) shows it and explains its key. Use the `billingQueryKey` prefix for bulk invalidation after subscription changes.
