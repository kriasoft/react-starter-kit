import { canManageOrgBilling } from "../lib/membership.js";
import { findOrganizationPlan, planLimits } from "../lib/plans.js";
import { organizationProcedure, router } from "../lib/trpc.js";

export const billingRouter = router({
  // Active subscription + limits of one organization. Explicit rather than read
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
        status: null,
        periodEnd: null,
        cancelAtPeriodEnd: false,
        limits: planLimits.free,
      };
    }

    const { plan, subscription } = await findOrganizationPlan(
      ctx.db,
      ctx.organizationId,
    );

    return {
      enabled,
      // Tells the UI whether to offer changes. Every member sees the plan, but
      // only owners and admins may change it.
      canManage: canManageOrgBilling(ctx.memberRole),
      plan,
      status: subscription?.status ?? null,
      periodEnd: subscription?.periodEnd ?? null,
      cancelAtPeriodEnd: subscription?.cancelAtPeriodEnd ?? false,
      limits: planLimits[plan],
    };
  }),
});
