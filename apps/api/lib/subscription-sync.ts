/**
 * @file Keeps the `subscription` table as Stripe has it. An event only says which
 * subscription to look at: it can be late, repeated or out of order. See ADR-0028.
 */

import { type Database, organization, subscription } from "@repo/db";
import type { BetterAuthOptions, DBAdapter } from "better-auth/types";
import { and, eq, isNull, or, type SQL } from "drizzle-orm";
import type Stripe from "stripe";

import type { StripeSettings } from "./stripe";

const toDate = (seconds: number | null) =>
  seconds === null ? null : new Date(seconds * 1000);

/**
 * Handles a webhook. Throws if it fails, so that Stripe sends the event again, but
 * not for a subscription that is none of ours, which would fail every time.
 */
export async function syncSubscriptionFromEvent(
  db: Database,
  settings: StripeSettings,
  event: Stripe.Event,
) {
  let subscriptionId: string | undefined;
  switch (event.type) {
    case "checkout.session.completed": {
      const { subscription } = event.data.object;
      subscriptionId =
        typeof subscription === "string" ? subscription : subscription?.id;
      break;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      subscriptionId = event.data.object.id;
      break;
    default:
      return;
  }
  // A checkout can also be for a one-time payment
  if (!subscriptionId) return;

  const { customer, metadata } = event.data.object;
  const customerId = typeof customer === "string" ? customer : customer?.id;
  // Either can be missing: a subscription from the Dashboard names no organization, and
  // of two checkouts started at once, only one has the customer the organization keeps
  const owner = or(
    metadata?.referenceId
      ? eq(organization.id, metadata.referenceId)
      : undefined,
    customerId ? eq(organization.stripeCustomerId, customerId) : undefined,
  );
  if (owner) await syncSubscription(db, settings, subscriptionId, owner);
}

/**
 * Writes what Stripe says about a subscription now. Does nothing if `owner` matches
 * no organization, because it was deleted or belongs to another product.
 *
 * Asks Stripe while it holds the organization's row. Otherwise, of two calls at once,
 * the one with the older answer could write last. The lock also keeps the organization
 * from being deleted in between, which would leave the row behind.
 */
export async function syncSubscription(
  db: Database,
  { client, plans }: StripeSettings,
  stripeSubscriptionId: string,
  owner: SQL,
) {
  await db.transaction(async (tx) => {
    const [org] = await tx
      .select({ id: organization.id })
      .from(organization)
      .where(owner)
      .for("no key update"); // Unlike "update", lets others add members meanwhile
    if (!org) return;

    const current = await client.subscriptions.retrieve(
      stripeSubscriptionId,
      {},
      // Others can be waiting for the lock, and Stripe repeats the event anyway
      { timeout: 5_000, maxNetworkRetries: 0 },
    );

    const findPlan = ({ price }: Stripe.SubscriptionItem) =>
      plans.find(
        (plan) =>
          plan.priceId === price.id || plan.annualDiscountPriceId === price.id,
      );
    const item = current.items.data.find(findPlan) ?? current.items.data[0];
    const plan = item && findPlan(item)?.name;
    const values = {
      // Of two equal subscriptions, the newest decides the plan. The row can be older,
      // from the start of the checkout, or newer, from a late event.
      createdAt: new Date(current.created * 1000),
      status: current.status,
      stripeSubscriptionId,
      stripeCustomerId:
        typeof current.customer === "string"
          ? current.customer
          : current.customer.id,
      periodStart: toDate(item?.current_period_start ?? null),
      periodEnd: toDate(item?.current_period_end ?? null),
      // Never cleared: they are the only record that the organization has used its trial
      trialStart: toDate(current.trial_start) ?? undefined,
      trialEnd: toDate(current.trial_end) ?? undefined,
      cancelAtPeriodEnd: current.cancel_at_period_end,
      cancelAt: toDate(current.cancel_at),
      canceledAt: toDate(current.canceled_at),
      endedAt: toDate(current.ended_at),
      seats: item?.quantity ?? 1,
      billingInterval: item?.price.recurring?.interval,
      stripeScheduleId:
        typeof current.schedule === "string"
          ? current.schedule
          : (current.schedule?.id ?? null),
    };

    // Take or add a row only for one of our plans, and not while its first payment is
    // due or has failed: the row of its checkout stays free for the next one.
    const hasStarted =
      current.status !== "incomplete" &&
      current.status !== "incomplete_expired";
    const newPlan = hasStarted ? plan : undefined;
    const rowId = current.metadata.subscriptionId;
    const updated = await tx
      .update(subscription)
      // Without a plan, because its price is no longer offered, the stored one stays
      .set({ ...values, plan })
      .where(
        or(
          eq(subscription.stripeSubscriptionId, stripeSubscriptionId),
          // The row its checkout started from, unless another subscription has it:
          // the plugin uses the row of an abandoned checkout again
          newPlan && rowId
            ? and(
                eq(subscription.id, rowId),
                eq(subscription.referenceId, org.id),
                isNull(subscription.stripeSubscriptionId),
              )
            : undefined,
        ),
      )
      .returning({ id: subscription.id });

    if (updated.length > 0) return;
    if (newPlan) {
      await tx.insert(subscription).values({
        ...values,
        plan: newPlan,
        referenceId: org.id,
      });
    } else if (!plan) {
      // Can be another product, or a price that is missing from the environment
      console.warn(
        `Subscription ${stripeSubscriptionId} of ${org.id} ignored: its price is none of our plans`,
      );
    }
  });
}

/**
 * Lets the plugin set the plan only of a row without a Stripe subscription. It does so
 * when someone starts a checkout or returns from one. It reads first and writes later,
 * so it could undo what `syncSubscription()` has written since.
 *
 * Part of the plugin's own UPDATE, not a check before it, which would leave a gap as
 * well. If no row matches, the plugin moves on.
 */
export function keepSyncedSubscriptions(
  createAdapter: (options: BetterAuthOptions) => DBAdapter<BetterAuthOptions>,
) {
  return (options: BetterAuthOptions): DBAdapter<BetterAuthOptions> => {
    const adapter = createAdapter(options);
    const { update } = adapter;
    // In place: Better Auth finds its schema check by this object
    return Object.assign(adapter, {
      update: (data) =>
        // Both of these writes set the plan
        data.model === "subscription" && "plan" in data.update
          ? update({
              ...data,
              where: [
                ...data.where,
                { field: "stripeSubscriptionId", value: null },
              ],
            })
          : update(data),
    } satisfies Pick<DBAdapter<BetterAuthOptions>, "update">);
  };
}
