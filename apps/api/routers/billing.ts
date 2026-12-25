import { canManageOrgBilling } from "../lib/membership.js";
import {
  findOrganizationPlan,
  hasUsedTrial,
  planLimits,
  PRO_TRIAL_DAYS,
} from "../lib/plans.js";
import { organizationProcedure, router } from "../lib/trpc.js";

export const billingRouter = router({
  // Plan, limits and subscription of one organization. Explicit rather than read
  // from the session, which another tab can switch: the client would cache one
  // organization's plan under another's key.
  subscription: organizationProcedure.query(async ({ ctx }) => {
    const enabled = Boolean(
      ctx.env.STRIPE_SECRET_KEY &&
      ctx.env.STRIPE_WEBHOOK_SECRET &&
      ctx.env.STRIPE_STARTER_PRICE_ID &&
      ctx.env.STRIPE_PRO_PRICE_ID,
    );

    if (!enabled) {
      return {
        enabled,
        // Nothing to manage while billing is off, so no caller may.
        canManage: false,
        plan: "free" as const,
        limits: planLimits.free,
        subscription: null,
        offers: [],
      };
    }

    const { plan, subscription } = await findOrganizationPlan(
      ctx.db,
      ctx.organizationId,
    );

    // Tells the UI whether to offer changes. Every member sees the plan, but
    // only owners and admins may change it.
    const canManage = canManageOrgBilling(ctx.memberRole);

    return {
      enabled,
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
      // What the caller can check out. Nothing next to a subscription, which is
      // changed in the portal instead.
      offers:
        subscription || !canManage
          ? []
          : [
              {
                plan: "starter" as const,
                limits: planLimits.starter,
                trialDays: null,
              },
              {
                plan: "pro" as const,
                limits: planLimits.pro,
                trialDays: (await hasUsedTrial(ctx.db, ctx.organizationId))
                  ? null
                  : PRO_TRIAL_DAYS,
              },
            ],
    };
  }),
});
