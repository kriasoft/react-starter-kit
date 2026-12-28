/**
 * @file Ends a subscription before its paid period does. Refunds, credits and
 * charges nothing, and refuses what could need one. Also keeps every ended
 * subscription ended when a webhook arrives late. See ADR-0027.
 */

import { type Database, subscription } from "@repo/db";
import { TRPCError } from "@trpc/server";
import type { BetterAuthOptions, DBAdapter } from "better-auth/types";
import { and, eq } from "drizzle-orm";
import type Stripe from "stripe";

const toDate = (seconds: number | null) =>
  seconds === null ? null : new Date(seconds * 1000);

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
  stripeClient: Stripe,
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
  const [row] = await db
    .select({ id: subscription.id })
    .from(subscription)
    .where(
      and(
        eq(subscription.referenceId, organizationId),
        eq(subscription.stripeSubscriptionId, stripeSubscriptionId),
      ),
    );

  let current: Stripe.Subscription | undefined =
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
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message:
          "The subscription has changed, or something in it is not settled yet. Check it in the billing portal, or contact support.",
      });
    }
    current = await stripeClient.subscriptions.cancel(
      stripeSubscriptionId,
      // Stripe's defaults, spelled out because they decide about money
      { invoice_now: false, prorate: false },
      // The SDK would repeat it long after the checks. The user can, with new ones.
      { maxNetworkRetries: 0 },
    );
  }

  // Not left to the webhook, which can be late or lost
  await recordEndedSubscription(db, current);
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

/**
 * Keeps an ended subscription ended. Stripe can deliver an older update after the
 * cancellation, and the plugin writes what it says, which would bring the plan back
 * for good. In Stripe, `canceled` is final.
 *
 * Part of the plugin's own UPDATE, not a check before it, so that an event handled
 * at the same time cannot slip through. If no row matches, the plugin logs a warning
 * and moves on.
 */
export function keepSubscriptionsEnded(
  createAdapter: (options: BetterAuthOptions) => DBAdapter<BetterAuthOptions>,
) {
  return (options: BetterAuthOptions): DBAdapter<BetterAuthOptions> => {
    const adapter = createAdapter(options);
    const { update } = adapter;
    // In place: Better Auth finds its schema check by this object
    return Object.assign(adapter, {
      update: (data) => {
        const { stripeSubscriptionId, status } = data.update;
        // Every write of a status from Stripe names the subscription, except the
        // one for its end
        if (
          data.model !== "subscription" ||
          !stripeSubscriptionId ||
          status === "canceled"
        ) {
          return update(data);
        }
        return update({
          ...data,
          where: [
            ...data.where,
            // Either of these. The plugin can reuse the row for another subscription.
            {
              field: "status",
              operator: "ne",
              value: "canceled",
              connector: "OR",
            },
            {
              field: "stripeSubscriptionId",
              operator: "ne",
              value: stripeSubscriptionId,
              connector: "OR",
            },
          ],
        });
      },
    } satisfies Pick<DBAdapter<BetterAuthOptions>, "update">);
  };
}

/** Writes what the Stripe plugin writes for `customer.subscription.deleted`. */
async function recordEndedSubscription(
  db: Database,
  ended: Stripe.Subscription,
) {
  await db
    .update(subscription)
    .set({
      status: "canceled",
      cancelAtPeriodEnd: ended.cancel_at_period_end,
      cancelAt: toDate(ended.cancel_at),
      canceledAt: toDate(ended.canceled_at),
      endedAt: toDate(ended.ended_at),
      stripeScheduleId: null,
    })
    .where(eq(subscription.stripeSubscriptionId, ended.id));
}
