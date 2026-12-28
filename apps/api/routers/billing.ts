import { planLimits } from "@repo/core";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { endSubscription } from "../lib/end-subscription.js";
import { canManageOrgBilling, countMembers } from "../lib/membership.js";
import { findOrganizationPlan, hasUsedTrial } from "../lib/plans.js";
import { createStripeSettings, getStripeConfig } from "../lib/stripe.js";
import { organizationProcedure, router } from "../lib/trpc.js";

type BillingInterval = "month" | "year";

/** The stored interval, or null if it is missing or none that the app offers. */
function toInterval(stored?: string | null): BillingInterval | null {
  return stored === "month" || stored === "year" ? stored : null;
}

export const billingRouter = router({
  // Plan, limits and subscription of one organization, named by the request: the
  // session need not name the one on the page.
  subscription: organizationProcedure.query(async ({ ctx }) => {
    const config = getStripeConfig(ctx.env);
    // No plan or limits: without billing, there is no plan to be on
    if (!config) return { enabled: false as const };

    const { plan, subscription } = await findOrganizationPlan(
      ctx.db,
      ctx.organizationId,
    );

    // Tells the UI whether to offer changes. Every member sees the plan, but
    // only owners and admins may change it.
    const canManage = canManageOrgBilling(ctx.memberRole);

    // Stripe uses either field, depending on the billing mode
    const cancelAt =
      subscription?.cancelAt ??
      (subscription?.cancelAtPeriodEnd ? subscription.periodEnd : null);
    const isChangeScheduled = Boolean(subscription?.stripeScheduleId);
    const interval = toInterval(subscription?.billingInterval);

    const canCheckOut = canManage && !subscription;
    // Stripe's portal confirms the switch. See ADR-0026 for what rules it out.
    const canSwitch =
      canManage &&
      (subscription?.status === "active" ||
        subscription?.status === "trialing") &&
      !cancelAt &&
      !subscription.cancelAtPeriodEnd && // Its date can be missing
      !isChangeScheduled;
    const isTrialUsed =
      canCheckOut && (await hasUsedTrial(ctx.db, ctx.organizationId));
    const plans = canCheckOut || canSwitch ? config.plans : [];
    const memberCount =
      plans.length > 0 ? await countMembers(ctx.db, ctx.organizationId) : 0;

    // What the caller can check out or, with a subscription, switch to
    const offers = plans.flatMap((offer) => {
      const isCurrent = offer.name === subscription?.plan;
      const intervals: BillingInterval[] = offer.annualDiscountPriceId
        ? ["month", "year"]
        : ["month"];
      // Without a known interval, any of the current plan could be the current one
      const available = isCurrent
        ? intervals.filter((other) => interval && other !== interval)
        : intervals;
      if (available.length === 0) return [];
      const limits = planLimits[offer.name];
      // Picked field by field, so that no price ID reaches the client
      return {
        plan: offer.name,
        limits,
        intervals: available,
        // Only checkout starts a trial
        trialDays:
          canCheckOut && offer.freeTrial && !isTrialUsed
            ? offer.freeTrial.days
            : null,
        // Everyone stays, but nobody can join (ADR-0019)
        wouldExceedMemberLimit: limits.members < memberCount,
      };
    });

    // Whether to offer `end`, which asks Stripe and can still refuse
    const canEndNow =
      canManage &&
      subscription?.status === "active" &&
      !isChangeScheduled &&
      cancelAt !== null &&
      cancelAt.getTime() === subscription.periodEnd?.getTime(); // Or it renews first

    return {
      enabled: true as const,
      canManage,
      plan,
      limits: planLimits[plan],
      // Its plan is not always the one above: unpaid or paused, it entitles to
      // nothing.
      subscription: subscription
        ? {
            plan: subscription.plan,
            status: subscription.status,
            trialEnd: subscription.trialEnd,
            periodEnd: subscription.periodEnd,
            cancelAt,
            interval,
            isChangeScheduled,
            // What `end` takes, so that it ends the one the user has seen
            endNow:
              canEndNow && subscription.stripeSubscriptionId
                ? {
                    stripeSubscriptionId: subscription.stripeSubscriptionId,
                    expectedCancelAt: cancelAt,
                  }
                : null,
          }
        : null,
      offers,
    };
  }),

  // Ends a subscription that is paid but no longer renews, before its last day. Not
  // through the Stripe plugin, whose cancel endpoint opens the portal instead.
  end: organizationProcedure
    .input(
      z.object({
        stripeSubscriptionId: z.string().min(1),
        expectedCancelAt: z.iso
          .datetime()
          .transform((value) => new Date(value)),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!canManageOrgBilling(ctx.memberRole)) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Only owners and admins can end the subscription",
        });
      }
      const stripe = createStripeSettings(ctx.env);
      if (!stripe) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Billing is turned off",
        });
      }
      await endSubscription(ctx.db, stripe.client, {
        organizationId: ctx.organizationId,
        stripeSubscriptionId: input.stripeSubscriptionId,
        expectedCancelAt: input.expectedCancelAt,
      });
    }),
});
