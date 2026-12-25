/**
 * @file Subscription state and Stripe redirects.
 *
 * Reads go through tRPC, which joins the subscription row with plan limits.
 * Writes go through the Better Auth client, because the Stripe plugin owns the
 * checkout session, the organization authorization check, and the redirect.
 */

import {
  keepPreviousData,
  queryOptions,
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

/** Billing of the organization in scope. */
export function billingQueryOptions({ userId, organizationId }: TenantScope) {
  return queryOptions({
    queryKey: [...billingQueryKey, { userId, organizationId }] as const,
    queryFn: () =>
      trpcClient.billing.subscription.query(
        { organizationId },
        { context: { userId } },
      ),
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
 * Whether to link to the billing page. Not until the API confirms billing, but also
 * when the request fails, since only an answer proves that there is none. The page
 * then shows the error.
 *
 * Billing is on or off for the whole deployment, so the previous organization's
 * answer holds while the next one loads, and the link does not blink on a switch.
 *
 * Always in development, or nothing in the app would tell a developer that billing
 * exists. The page then says how to set it up. In production that link would be a
 * dead end for customers.
 */
export function useIsBillingLinkVisible(scope: TenantScope): boolean {
  const { data: isEnabled, isError } = useQuery({
    ...billingQueryOptions(scope),
    placeholderData: keepPreviousData,
    select: ({ enabled }) => enabled,
  });
  return import.meta.env.DEV || (isEnabled ?? isError);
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
        referenceId: organizationId,
        customerType: "organization", // The API refuses any other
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
        referenceId: organizationId,
        customerType: "organization", // The API refuses any other
        returnUrl: window.location.href,
        fetchOptions: { headers: forUser(userId) },
      });
      if (error) throw error;
    },
  });
}
