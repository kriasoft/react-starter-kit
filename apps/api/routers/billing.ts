import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { findMemberRole } from "../lib/membership.js";
import {
  canManageOrgBilling,
  planLimits,
  type PlanName,
} from "../lib/plans.js";
import { protectedProcedure, router } from "../lib/trpc.js";

export const billingRouter = router({
  // Active subscription + limits of one organization. Explicit rather than read
  // from the session, which another tab can switch: the client would cache one
  // organization's plan under another's key.
  subscription: protectedProcedure
    .input(z.object({ organizationId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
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

      const { organizationId } = input;

      // The ID comes from the client, so without this lookup anyone could read
      // any organization's plan. The role rides along: every member may see the
      // plan, but only owners and admins may change it, and the UI has no other
      // way to know that before Better Auth rejects the checkout.
      const role = await findMemberRole(ctx.db, organizationId, ctx.user.id);

      if (!role) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Not a member of this organization",
        });
      }

      const sub = await ctx.db.query.subscription.findFirst({
        where: (s, { eq, and, inArray }) =>
          and(
            eq(s.referenceId, organizationId),
            inArray(s.status, ["active", "trialing"]),
          ),
      });

      const plan = sub?.plan ?? "free";

      if (!(plan in planLimits)) {
        throw new Error(`Unknown plan "${plan}"`);
      }

      return {
        enabled,
        canManage: canManageOrgBilling(role),
        plan,
        status: sub?.status ?? null,
        periodEnd: sub?.periodEnd ?? null,
        cancelAtPeriodEnd: sub?.cancelAtPeriodEnd ?? false,
        limits: planLimits[plan as PlanName],
      };
    }),
});
