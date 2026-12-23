/**
 * @file Subscription state and Stripe redirects.
 *
 * Reads go through tRPC, which joins the subscription row with plan limits.
 * Writes go through the Better Auth client, because the Stripe plugin owns the
 * checkout session, the organization authorization check, and the redirect.
 */

import {
  queryOptions,
  skipToken,
  useMutation,
  useQuery,
} from "@tanstack/react-query";

import { auth } from "../auth";
import { retryUnlessDenied } from "../errors";
import { forUser } from "../for-user";
import { trpcClient } from "../trpc";
import type { TenantScope } from "./session";

// Partial key for bulk invalidation (e.g. after subscription change)
export const billingQueryKey = ["billing", "subscription"] as const;

/** Paid plans offered at checkout. Mirrors `planLimits` in `apps/api/lib/plans.ts`. */
export type PaidPlan = "starter" | "pro";

/** Billing of the organization in scope, or of the user when there is none. */
export function billingQueryOptions(scope: TenantScope) {
  const { userId } = scope;
  const organizationId = scope.organizationId ?? null;

  return queryOptions({
    queryKey: [...billingQueryKey, { userId, organizationId }] as const,
    queryFn: userId
      ? () =>
          trpcClient.billing.subscription.query(
            { organizationId },
            { context: { userId } },
          )
      : skipToken,
    // The user can lose access at any time, so ask again on every mount and each
    // time the tab becomes visible.
    staleTime: 0,
    retry: retryUnlessDenied,
  });
}

export function useBillingQuery(scope: TenantScope) {
  return useQuery(billingQueryOptions(scope));
}

/**
 * Bills the organization when there is one, the user otherwise – the same scope
 * `billingQueryOptions()` reads.
 */
function billingReference(organizationId?: string | null) {
  return organizationId
    ? ({ referenceId: organizationId, customerType: "organization" } as const)
    : {};
}

/**
 * Sends the user to Stripe Checkout.
 *
 * Better Auth resolves with `{ error }` instead of throwing, so both mutations
 * here rethrow it. Discarding it leaves the button looking functional while an
 * authorization or Stripe failure silently does nothing.
 */
export function useUpgradeSubscription({
  userId,
  organizationId,
}: TenantScope) {
  return useMutation({
    mutationFn: async (plan: PaidPlan) => {
      const returnUrl = window.location.href;
      const { error } = await auth.subscription.upgrade({
        ...billingReference(organizationId),
        plan,
        successUrl: returnUrl,
        cancelUrl: returnUrl,
        fetchOptions: { headers: forUser(userId) },
      });
      if (error) throw error;
    },
  });
}

/** Sends the user to the Stripe customer portal to manage an existing subscription. */
export function useBillingPortal({ userId, organizationId }: TenantScope) {
  return useMutation({
    mutationFn: async () => {
      const { error } = await auth.subscription.billingPortal({
        ...billingReference(organizationId),
        returnUrl: window.location.href,
        fetchOptions: { headers: forUser(userId) },
      });
      if (error) throw error;
    },
  });
}
