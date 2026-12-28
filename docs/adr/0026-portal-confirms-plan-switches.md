# ADR-0026 Stripe's portal confirms a plan switch

## Context

A switch between plans, or between monthly and annual billing, changes what an organization pays, often at once. The page has no prices, and people have to see the amount before they agree. The Stripe plugin's upgrade endpoint can open the customer portal on a page that confirms one change, but always with the default portal configuration of the Stripe account. Stripe refuses if that configuration does not allow the change.

## Decision

**The billing page names the change, and the portal confirms it.** The operator allows plan switches in the default portal configuration, [once per Stripe mode](../billing/checkout.md#switching-plans). If Stripe refuses, the reason goes to the API log, and the customer gets a message of ours, because Stripe's is for the operator. The API refuses the plugin's `scheduleAtPeriodEnd`, which would switch without that page.

**Only an active or trialing subscription can switch.** If it has ended meanwhile, the same request opens a checkout, which asks for confirmation as well. In any other status it is [refused](../billing/checkout.md#one-subscription-per-organization).

**A switch during a trial is allowed.** By Stripe's default it ends the trial and invoices at once, so the page warns that it can. It starts no trial, because only checkout does, so there is still one per organization.

**The page offers no switch while a cancellation is scheduled.** Stripe does not document whether the cancellation survives the switch, so someone could pay for a year of a subscription that still ends. The owner keeps the subscription in the portal first. Nor does it while another change is scheduled, because the portal does not allow that.

`billing.subscription` applies these two rules to what it offers, but the upgrade endpoint does not enforce them: the portal has its own **Switch plan**, which the app cannot restrict, and Stripe asks for confirmation either way.

## Alternatives

- **Changing the subscription through Stripe's API** – works without portal settings, but the app would have to show the price, the proration and the tax itself, and handle a payment that needs authentication.
- **A portal configuration created by the app** – no manual step, but the plugin has no option to use it.
- **A checkout for the new plan** – would make a second subscription.

## Consequences

An operator who skips the portal settings finds out from the first refused switch, and from the reason in the API log.

The page does not know how the portal is configured, so its text must stay true for any configuration.

Each plan must stay a single price. With seats or more line items (`seatPriceId`, `lineItems`), the plugin can change the subscription directly, without the portal's confirmation.
