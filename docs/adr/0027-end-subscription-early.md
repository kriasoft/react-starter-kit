# ADR-0027 Ending a subscription early is its own decision, and moves no money

## Context

Canceling in Stripe's portal turns the renewal off, and the organization keeps its plan until the last paid day. That is a good default, but a live subscription also blocks deleting the organization ([ADR-0018](./0018-organization-deletion.md)) and the account of someone who is alone in it ([ADR-0025](./0025-account-deletion.md)), so someone who wants to leave could have to wait up to a year.

Ending it at once is final, and touches money. Depending on its options and on what is open, a cancellation in Stripe creates a credit or a final invoice, stops collecting the customer's other invoices, and drops prorations that are not invoiced yet.

## Decision

Owners and admins can end a subscription early in Billing, through `billing.end` (`apps/api/lib/end-subscription.ts`):

- **Only once its renewal is off.** Turning it off stays the first step, in the portal, and waiting stays the default. Each confirmation is about one subscription of one organization, and nothing else in the app ends a subscription as a side effect.
- **No refund, credit or final invoice** (`prorate: false`, `invoice_now: false`). This is a default of the kit, not a statement about what a customer is owed. A product adapts it, and the text of the dialog, to its terms and the law.
- **Only where nothing is left open.** The subscription must be active and paid, without an open invoice, pending change, schedule, metered price or item that awaits the next invoice. Stripe drops prorations that are not billed yet, so otherwise someone could upgrade, use the plan for months, and end it before paying the difference. One refusal covers all of these, and sends people to the portal or support.
- **Stripe decides, not the database.** The request carries the subscription and the end date from the dialog, and both must still match in Stripe. Without the date, somebody who agreed to lose two weeks could lose the year that has been paid since. The database only decides whether to show the button.
- **Repeating is safe.** A subscription that has already ended is a success, so a retry finishes what a lost response or a failed write left open. The Stripe ID in the request keeps a retry away from a later subscription.
- **An ended subscription stays ended.** The API writes the end itself, because a webhook can be late or lost. Stripe also delivers events out of order, and the plugin writes what they say, so `keepSubscriptionsEnded()` adds a condition to the plugin's own `UPDATE`: a row that is `canceled` stays so for the same Stripe subscription. In Stripe, that status is final.

## Alternatives

- **"Cancel immediately" in the portal** – Stripe's setting replaces the cancellation at the end of the period, for everyone, and cannot check any of the above.
- **The plugin's `/subscription/cancel`** – only opens the portal, and is [disabled](../specs/billing.md#decision-rationale).
- **A prorated refund** – how much, and whether at all, differs between products and countries.
- **Asking Stripe again after each update event** – leaves a gap between the plugin's write and the correction. Looking at the row before the plugin writes leaves one too.
- **A database trigger that keeps the status** – the kit regenerates its only migration ([ADR-0021](./0021-kit-and-project-migrations.md)), which would drop the trigger without a word.
- **Ending the subscription when the organization is deleted** – rejected in ADR-0018.

## Consequences

Once the subscription has ended, it no longer blocks deleting the organization. That remains up to its owners, while admins can end the subscription as well.

Stripe cannot cancel on a condition. If somebody turns the renewal back on in the moment between the last check and the cancellation, the subscription ends anyway.

The checks look at this subscription, not at everything the customer owes. A cancellation also stops Stripe from collecting the customer's other open invoices, such as one left from an earlier subscription.
