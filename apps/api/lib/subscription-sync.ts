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
export async function handleSubscriptionEvent(
  db: Database,
  settings: StripeSettings,
  event: Stripe.Event,
) {
  let stripeSubscriptionId: string | undefined;
  switch (event.type) {
    case "checkout.session.completed": {
      const purchased = event.data.object.subscription;
      stripeSubscriptionId =
        typeof purchased === "string" ? purchased : purchased?.id;
      break;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      stripeSubscriptionId = event.data.object.id;
      break;
    default:
      return;
  }
  // A checkout can also be for a one-time payment
  if (!stripeSubscriptionId) return;

  const { customer, metadata } = event.data.object;
  const customerId = typeof customer === "string" ? customer : customer?.id;
  // Either can be missing: a subscription from the Dashboard names no organization, and
  // an operator can have given the organization another customer
  const organizationWhere = or(
    metadata?.referenceId
      ? eq(organization.id, metadata.referenceId)
      : undefined,
    customerId ? eq(organization.stripeCustomerId, customerId) : undefined,
  );
  if (organizationWhere) {
    await syncSubscription(
      db,
      settings,
      stripeSubscriptionId,
      organizationWhere,
    );
  }
}

/**
 * Writes what Stripe says about a subscription now. Does nothing if
 * `organizationWhere` matches no organization: it was deleted, or the subscription is
 * for another product. Throws if several match, or if the subscription's row is another
 * organization's: a guess could give the plan to one that did not pay.
 *
 * Asks Stripe while it holds the organization's row. Otherwise, of two calls at once,
 * the one with the older answer could write last. The lock also keeps the organization
 * from being deleted in between, which would leave the row behind.
 */
export async function syncSubscription(
  db: Database,
  { client, plans }: StripeSettings,
  stripeSubscriptionId: string,
  organizationWhere: SQL,
) {
  await db.transaction(async (tx) => {
    const [org, other] = await tx
      .select({ id: organization.id })
      .from(organization)
      .where(organizationWhere)
      .for("no key update"); // Unlike "update", lets others add members meanwhile
    if (!org) return;
    if (other) {
      throw new Error(
        `Subscription ${stripeSubscriptionId} matches multiple organizations`,
      );
    }

    const current = await client.subscriptions.retrieve(
      stripeSubscriptionId,
      {},
      // Others can be waiting for the lock, and Stripe or the user can try again
      { timeout: 5_000, maxNetworkRetries: 0 },
    );

    const findPlan = ({ price }: Stripe.SubscriptionItem) =>
      plans.find(
        (plan) =>
          plan.priceId === price.id || plan.annualDiscountPriceId === price.id,
      );
    const item = current.items.data.find(findPlan) ?? current.items.data[0];
    const plan = item && findPlan(item)?.name;
    if (!plan) {
      // A retired price, another product, or a price missing from the environment
      console.warn(
        `Subscription ${stripeSubscriptionId} of ${org.id}: its price is none of our plans`,
      );
    }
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
    const planIfStarted = hasStarted ? plan : undefined;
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
          planIfStarted && rowId
            ? and(
                eq(subscription.id, rowId),
                eq(subscription.referenceId, org.id),
                isNull(subscription.stripeSubscriptionId),
              )
            : undefined,
        ),
      )
      .returning({ referenceId: subscription.referenceId });

    if (updated.some((row) => row.referenceId !== org.id)) {
      throw new Error(
        `Subscription ${stripeSubscriptionId} already belongs to another organization`,
      );
    }
    if (planIfStarted && updated.length === 0) {
      await tx.insert(subscription).values({
        ...values,
        plan: planIfStarted,
        referenceId: org.id,
      });
    }
  });
}

/**
 * The plugin reads first and writes later, so it could undo what another request has
 * written since. This lets it set
 * - the plan only of a row without a Stripe subscription, when someone starts a checkout
 *   or returns from one, because `syncSubscription()` owns the row from then on
 * - the Stripe customer only of an organization without one. After two first upgrades at
 *   once, `enforceSingleSubscription()` refuses the checkout of the other customer.
 *
 * Part of the plugin's own UPDATE, not a check before it, which would leave a gap as
 * well. Better Auth promises that a condition holds under concurrent writes only for
 * `incrementOne()`, not for `update()`. If no row matches, the plugin moves on.
 */
export function protectBillingWrites(
  createAdapter: (options: BetterAuthOptions) => DBAdapter<BetterAuthOptions>,
) {
  return (options: BetterAuthOptions): DBAdapter<BetterAuthOptions> => {
    const adapter = createAdapter(options);
    const { incrementOne, update } = adapter;
    // In place: Better Auth finds its schema check by this object
    return Object.assign(adapter, {
      update: (data) => {
        const guardedField =
          data.model === "subscription" && "plan" in data.update
            ? "stripeSubscriptionId"
            : data.model === "organization" && "stripeCustomerId" in data.update
              ? "stripeCustomerId"
              : undefined;
        return guardedField
          ? incrementOne({
              model: data.model,
              where: [...data.where, { field: guardedField, value: null }],
              increment: {},
              set: data.update,
            })
          : update(data);
      },
    } satisfies Pick<DBAdapter<BetterAuthOptions>, "update">);
  };
}
