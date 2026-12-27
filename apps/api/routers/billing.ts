import { planLimits } from "@repo/core";

import { countMembers } from "../lib/invitations.js";
import { canManageOrgBilling } from "../lib/membership.js";
import { findOrganizationPlan, hasUsedTrial } from "../lib/plans.js";
import { getStripeConfig } from "../lib/stripe.js";
import { organizationProcedure, router } from "../lib/trpc.js";

type BillingInterval = "month" | "year";

/** The interval of the subscription's price, or null if it is not one for sale. */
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
    const interval = toInterval(subscription?.billingInterval);

    const canCheckOut = canManage && !subscription;
    // Stripe's portal confirms the switch. See ADR-0025 for what rules it out.
    const canSwitch =
      canManage &&
      (subscription?.status === "active" ||
        subscription?.status === "trialing") &&
      !cancelAt &&
      !subscription.stripeScheduleId &&
      // Names the subscription in the request
      subscription.stripeSubscriptionId !== null;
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
      // With one price, or an unknown interval, there is no other to switch to
      const available = !isCurrent
        ? intervals
        : interval && offer.annualDiscountPriceId
          ? intervals.filter((other) => other !== interval)
          : [];
      if (available.length === 0) return [];
      // Picked field by field, so that no price ID reaches the client
      return {
        plan: offer.name,
        limits: offer.limits,
        intervals: available,
        // Only checkout starts a trial
        trialDays:
          canCheckOut && offer.freeTrial && !isTrialUsed
            ? offer.freeTrial.days
            : null,
        // Everyone stays, but nobody can join (ADR-0019)
        isBelowMemberCount: offer.limits.members < memberCount,
      };
    });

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
            isChangeScheduled: subscription.stripeScheduleId !== null,
            stripeSubscriptionId: canSwitch
              ? subscription.stripeSubscriptionId
              : null,
          }
        : null,
      offers,
    };
  }),
});
