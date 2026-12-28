# ADR-0026 Stripe's portal confirms a plan switch

## Context

A switch between plans, or between monthly and annual billing, can charge an organization at once. People have to see the amount before they agree, and the billing page has no prices. The Stripe plugin can open the customer portal on a page that confirms one change, but only with the default portal configuration of the Stripe account, which has to allow that change.

## Decision

**The billing page names the change, and the portal shows the amount and confirms it.** The operator allows plan switches in the portal settings, [once per Stripe mode](../billing/checkout.md#switching-plans). The API refuses the plugin's `scheduleAtPeriodEnd`, which would switch without that page.

**A switch during a trial is allowed.** By Stripe's default it ends the trial and invoices at once, so the page warns that it can.

**The page offers no switch while a cancellation or another change is scheduled.** Stripe does not document whether a cancellation survives the switch, so someone could pay for a year of a subscription that still ends. A subscription with a scheduled change cannot be switched in the portal. The customer undoes either one there first.

Only the page applies this last rule. Enforcing it in the upgrade endpoint would not close the gap, because the portal has its own **Switch plan**, which the app cannot restrict. Stripe asks for confirmation either way.

## Alternatives

- **Changing the subscription through Stripe's API** – works without portal settings, but the app would have to show the price, the proration and the tax itself, and handle a payment that needs authentication.
- **A portal configuration created by the app** – no manual step, but the plugin has no option to use it.
- **A checkout for the new plan** – would make a second subscription.

## Consequences

The app does not check the portal settings. If they do not allow a switch, it fails when a customer tries it, and only the API log has the reason. The page's text must stay true for any settings.

A subscription must keep a single line item. With `seatPriceId` or `lineItems` on a plan, the plugin can change the subscription directly, without the portal's confirmation.
