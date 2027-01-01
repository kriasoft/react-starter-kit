/**
 * @file Ends a subscription before its paid period does. Refunds, credits and
 * charges nothing, and refuses what could need one. See ADR-0027.
 */

import { type Database, organization, subscription } from "@repo/db";
import { and, eq } from "drizzle-orm";
import type Stripe from "stripe";

import type { StripeSettings } from "./stripe";
import { syncSubscription } from "./subscription-sync";
import { RefusalError } from "./trpc";

/**
 * Ends one subscription of an organization in Stripe and in the database, if it still
 * ends at `expectedCancelAt`, as the user was shown. The caller checks their role.
 *
 * Safe to repeat: one that has ended already counts as success, so a retry after a
 * lost response or a failed write finishes the job. No other subscription is
 * touched, whatever the organization has bought since.
 */
export async function endSubscription(
  db: Database,
  settings: StripeSettings,
  {
    organizationId,
    stripeSubscriptionId,
    expectedCancelAt,
  }: {
    organizationId: string;
    stripeSubscriptionId: string;
    expectedCancelAt: Date;
  },
) {
  const { client: stripeClient } = settings;
  const [row] = await db
    .select({ id: subscription.id })
    .from(subscription)
    .where(
      and(
        eq(subscription.referenceId, organizationId),
        eq(subscription.stripeSubscriptionId, stripeSubscriptionId),
      ),
    );

  const current: Stripe.Subscription | undefined =
    row &&
    (await stripeClient.subscriptions.retrieve(stripeSubscriptionId, {
      expand: ["latest_invoice"],
    }));

  if (current?.status !== "canceled") {
    if (
      !current ||
      getCancelAt(current)?.getTime() !== expectedCancelAt.getTime() ||
      !(await isSettled(stripeClient, current))
    ) {
      throw new RefusalError({
        code: "PRECONDITION_FAILED",
        reason: "SUBSCRIPTION_NOT_ENDABLE",
        message:
          "The subscription has changed, or something in it is not settled yet. Check it in the billing portal, or contact support.",
      });
    }
    await stripeClient.subscriptions.cancel(
      stripeSubscriptionId,
      // Stripe's defaults, spelled out because they decide about money
      { invoice_now: false, prorate: false },
      // The SDK would repeat it long after the checks. The user can, with new ones.
      { maxNetworkRetries: 0 },
    );
  }

  // Not left to the webhook, which can be late or lost
  await syncSubscription(
    db,
    settings,
    stripeSubscriptionId,
    eq(organization.id, organizationId),
  );
}

/** The end of the paid period if it ends then, or undefined if it renews first. */
function getCancelAt({
  cancel_at,
  cancel_at_period_end,
  items,
}: Stripe.Subscription) {
  const periodEnd = items.data[0]?.current_period_end;
  // Stripe uses either field, depending on the billing mode
  const endsWithPeriod = cancel_at_period_end || cancel_at === periodEnd;
  return periodEnd && endsWithPeriod ? new Date(periodEnd * 1000) : undefined;
}

/**
 * Whether it is active and paid, and an early end leaves nothing open: a plan change
 * that is not paid or not in effect yet, usage, or an item for the next invoice. Stripe
 * would drop a proration, and stop collecting an open invoice.
 */
async function isSettled(stripeClient: Stripe, sub: Stripe.Subscription) {
  if (
    sub.status !== "active" ||
    typeof sub.latest_invoice !== "object" ||
    sub.latest_invoice?.status !== "paid" ||
    sub.pending_update ||
    sub.schedule ||
    sub.items.data.some(
      ({ price }) => price.recurring?.usage_type !== "licensed",
    )
  ) {
    return false;
  }
  const items = await stripeClient.invoiceItems.list({
    customer: typeof sub.customer === "string" ? sub.customer : sub.customer.id,
    pending: true,
    limit: 1,
  });
  if (items.data.length > 0) return false;
  // The latest one can be paid while an older one is still open
  const invoices = await stripeClient.invoices.list({
    subscription: sub.id,
    status: "open",
    limit: 1,
  });
  return invoices.data.length === 0;
}
