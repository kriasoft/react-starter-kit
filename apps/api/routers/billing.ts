import { TRPCError } from "@trpc/server";
import { z } from "zod";

import {
  canManageOrgBilling,
  planLimits,
  type PlanName,
} from "../lib/plans.js";
import { protectedProcedure, router } from "../lib/trpc.js";

export const billingRouter = router({
  // Active subscription + limits of one organization, or of the caller when
  // organizationId is null. Explicit rather than read from the session, which
  // another tab can switch: the client would cache one organization's plan
  // under another's key. Required, so omitting it cannot mean "personal".
  subscription: protectedProcedure
    .input(z.object({ organizationId: z.string().min(1).nullable() }))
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

      // Personal billing: the caller is the subscriber, so nothing to look up.
      let canManage = true;

      // The ID comes from the client, so without this lookup anyone could read
      // any organization's plan. The role rides along: every member may see the
      // plan, but only owners and admins may change it, and the UI has no other
      // way to know that before Better Auth rejects the checkout.
      if (organizationId) {
        const membership = await ctx.db.query.member.findFirst({
          columns: { role: true },
          where: (m, { and, eq }) =>
            and(
              eq(m.organizationId, organizationId),
              eq(m.userId, ctx.user.id),
            ),
        });

        if (!membership) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Not a member of this organization",
          });
        }

        canManage = canManageOrgBilling(membership.role);
      }

      const referenceId = organizationId ?? ctx.user.id;

      const sub = await ctx.db.query.subscription.findFirst({
        where: (s, { eq, and, inArray }) =>
          and(
            eq(s.referenceId, referenceId),
            inArray(s.status, ["active", "trialing"]),
          ),
      });

      const plan = sub?.plan ?? "free";

      if (!(plan in planLimits)) {
        throw new Error(`Unknown plan "${plan}"`);
      }

      return {
        enabled,
        canManage,
        plan,
        status: sub?.status ?? null,
        periodEnd: sub?.periodEnd ?? null,
        cancelAtPeriodEnd: sub?.cancelAtPeriodEnd ?? false,
        limits: planLimits[plan as PlanName],
      };
    }),
});
