/**
 * @file Subscription state, Stripe redirects, and ending a subscription early.
 *
 * Reads go through tRPC, which joins the subscription row with plan limits.
 * Checkout and the portal go through the Better Auth client, because the Stripe
 * plugin creates their sessions and checks access to the organization. Ending early
 * goes through tRPC, because the plugin cannot do it.
 */

import { msg } from "@lingui/core/macro";
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { auth } from "../auth";
import { retryUnlessDenied } from "../errors";
import { forUser } from "../for-user";
import { UiError } from "../i18n";
import { trpcClient } from "../trpc";
import type { TenantScope } from "./session";

// Partial key for bulk invalidation (e.g. after subscription change)
export const billingQueryKey = ["billing", "subscription"] as const;

export type Billing = Awaited<
  ReturnType<typeof trpcClient.billing.subscription.query>
>;
type EnabledBilling = Extract<Billing, { enabled: true }>;
export type PaidPlan = EnabledBilling["offers"][number]["plan"];
export type BillingInterval =
  EnabledBilling["offers"][number]["intervals"][number];
export type Subscription = NonNullable<EnabledBilling["subscription"]>;

/** Plans are product names, the same in every language. */
export function formatPlan(plan: string): string {
  return plan.charAt(0).toUpperCase() + plan.slice(1);
}

/** What a subscription's status means to the people it covers. */
export const subscriptionStatusLabels = {
  active: msg`Active`,
  trialing: msg`Trial`,
  past_due: msg`Payment failed`,
  unpaid: msg`Unpaid`,
  paused: msg`Paused`,
} as const;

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
 * How many members the plan includes. The limit is undefined while billing is off, or
 * once a request has failed for good: an outdated one could hide the invite form after
 * an upgrade, while the API decides anyway. During the retries, a known limit stays.
 * Without one, the first failure ends `isPending`, so that nothing waits for them.
 */
export function useMemberLimit(scope: TenantScope) {
  const { data, isPending, isError, failureCount } = useBillingQuery(scope);
  const limit = data?.enabled && !isError ? data.limits.members : undefined;
  return { limit, isPending: isPending && failureCount === 0 };
}

/**
 * Whether to link to the billing page. Not until the API confirms billing, but also
 * when the request fails, since only an answer proves that there is none. The page
 * then shows the error.
 *
 * Billing is on or off for the whole deployment, so the previous organization's
 * answer holds while the next one loads, and the link does not blink on a switch.
 *
 * Always in development, where the page says how to set billing up. In production
 * that would be a dead end for customers.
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
 * Whether an upgrade was refused because the organization has a subscription. The
 * plugin has its own code for an active one with the same plan.
 */
export function isSubscriptionExistsError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    (error.code === "SUBSCRIPTION_EXISTS" ||
      error.code === "ALREADY_SUBSCRIBED_PLAN")
  );
}

/**
 * Creates a Stripe Checkout or, for an active or trialing subscription, a page of the
 * customer portal that confirms the switch. Resolves with its URL. The page opens it,
 * because the user can have moved on: Better Auth's own redirect does not look, hence
 * `disableRedirect`.
 *
 * Better Auth resolves with `{ error }` instead of throwing, so this mutation and
 * the portal's rethrow it. Discarding it leaves the button looking functional while an
 * authorization or Stripe failure silently does nothing.
 *
 * A refusal because of an existing subscription means that this tab does not know of
 * it, or of its current price, so the billing is loaded again. The mutation waits for
 * that, and both show up together.
 */
export function useUpgradeSubscription({
  userId,
  organizationId,
}: TenantScope) {
  const queryClient = useQueryClient();
  return useMutation({
    // Not `onError`, which would replace the default one that logs the failure
    onSettled: (_, error) =>
      isSubscriptionExistsError(error)
        ? queryClient.invalidateQueries({ queryKey: billingQueryKey })
        : undefined,
    mutationFn: async ({
      plan,
      interval,
    }: {
      plan: PaidPlan;
      interval: BillingInterval;
    }) => {
      const returnUrl = window.location.href;
      const { data, error } = await auth.subscription.upgrade({
        referenceId: organizationId,
        customerType: "organization", // The API refuses any other
        plan,
        annual: interval === "year",
        successUrl: returnUrl,
        cancelUrl: returnUrl,
        // For the portal, which can open even if this tab knows of no subscription
        returnUrl,
        disableRedirect: true,
        fetchOptions: { headers: forUser(userId) },
      });
      if (error) throw error;
      // The type allows it for checkouts embedded in the app
      if (!data.url) {
        throw new UiError(msg`Stripe sent no page to open. Try again.`);
      }
      return data.url;
    },
  });
}

/** The same for the customer portal, to manage an existing subscription. */
export function useBillingPortal({ userId, organizationId }: TenantScope) {
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await auth.subscription.billingPortal({
        referenceId: organizationId,
        customerType: "organization", // The API refuses any other
        returnUrl: window.location.href,
        disableRedirect: true,
        fetchOptions: { headers: forUser(userId) },
      });
      if (error) throw error;
      return data.url;
    },
  });
}

/**
 * Ends a subscription before its last paid day. Takes what the user was shown, and
 * the API refuses if Stripe has something else by now, or anything is not settled
 * there. Safe to repeat after a failure.
 */
export function useEndSubscription({ userId, organizationId }: TenantScope) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (endNow: NonNullable<Subscription["endNow"]>) =>
      trpcClient.billing.end.mutate(
        { organizationId, ...endNow },
        { context: { userId } },
      ),
    // Also after a failure, which can hide a success or mean that something changed.
    // Awaited, so that the page and the outcome show up together.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: billingQueryKey }),
  });
}
