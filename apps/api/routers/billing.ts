import { planLimits } from "@repo/core";

import { canManageOrgBilling } from "../lib/membership.js";
import { findOrganizationPlan, hasUsedTrial } from "../lib/plans.js";
import { getStripeConfig } from "../lib/stripe.js";
import { organizationProcedure, router } from "../lib/trpc.js";

export const billingRouter = router({
  // Plan, limits and subscription of one organization. Explicit rather than read
  // from the session, which another tab can switch: the client would cache one
  // organization's plan under another's key.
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

    // An existing subscription is changed in the portal instead
    const canCheckOut = canManage && !subscription;
    const isTrialUsed =
      canCheckOut && (await hasUsedTrial(ctx.db, ctx.organizationId));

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
            // Stripe uses either field, depending on the billing mode
            cancelAt:
              subscription.cancelAt ??
              (subscription.cancelAtPeriodEnd ? subscription.periodEnd : null),
          }
        : null,
      // The plans the caller can check out. Picked field by field, so that no
      // price ID reaches the client.
      offers: canCheckOut
        ? config.plans.map(({ name, limits, freeTrial }) => ({
            plan: name,
            limits,
            trialDays: freeTrial && !isTrialUsed ? freeTrial.days : null,
          }))
        : [],
    };
  }),
});
