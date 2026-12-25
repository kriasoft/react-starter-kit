import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
} from "@repo/ui";
import { createFileRoute } from "@tanstack/react-router";
import { type ReactNode, useId, useLayoutEffect, useRef } from "react";

import {
  useOrganizationSwitcher,
  useTenantScope,
} from "#components/organization";
import { getErrorStatus } from "#lib/errors";
import {
  isSubscriptionExistsError,
  type Subscription,
  subscriptionStatusLabels,
  useBillingPortal,
  useBillingQuery,
  useUpgradeSubscription,
} from "#lib/queries/billing";
import { useActiveOrganizationLabel } from "#lib/queries/organization";
import type { TenantScope } from "#lib/queries/session";

export const Route = createFileRoute("/(app)/settings/billing")({
  staticData: { title: "Billing" },
  component: Billing,
});

function Billing() {
  const scope = useTenantScope();

  return (
    <div className="flex max-w-2xl flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">Billing</h1>
      {/* Keyed, so that a failed checkout does not outlive its organization
          when another tab switches. */}
      <BillingCard
        key={`${scope.userId}:${scope.organizationId}`}
        scope={scope}
      />
    </div>
  );
}

/** For the states that make no claim about the subscription. */
function BillingNotice({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

function Code({ children }: { children: string }) {
  return (
    <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs whitespace-nowrap text-foreground">
      {children}
    </code>
  );
}

function BillingNotSetUp() {
  // In production no link leads here, but a bookmark can. Customers cannot do
  // anything about it, so the instructions are for developers only.
  if (!import.meta.env.DEV) {
    return <BillingNotice>Billing is not set up for this app.</BillingNotice>;
  }

  return (
    <BillingNotice>
      Billing is not set up. Add the four required <Code>STRIPE_*</Code>{" "}
      variables to <Code>.env.local</Code> and restart <Code>bun dev</Code>, as
      the{" "}
      <a
        href="https://reactstarter.com/billing/"
        target="_blank"
        rel="noreferrer"
        className="rounded-sm text-foreground underline underline-offset-4 outline-hidden focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        billing guide
      </a>{" "}
      explains. Without them, a production build does not link to this page.
    </BillingNotice>
  );
}

function BillingCard({ scope }: { scope: TenantScope }) {
  const { data: billing, isPending, error } = useBillingQuery(scope);
  const upgrade = useUpgradeSubscription(scope);
  const portal = useBillingPortal(scope);
  const organizationLabel = useActiveOrganizationLabel();
  const { isSwitching } = useOrganizationSwitcher();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const offersId = useId();

  // By a subscription that may not have reached the database yet, so there is no
  // telling what the plan is, and another upgrade would be refused too
  const wasRefused = isSubscriptionExistsError(upgrade.error);

  // A refusal removes the upgrade buttons, and the focus with them. After the
  // commit, because any of them can have it by then. Leave a focus that is elsewhere.
  useLayoutEffect(() => {
    if (wasRefused && document.activeElement === document.body) {
      headingRef.current?.focus();
    }
  }, [wasRefused]);

  // An unknown subscription must not fall through to the free-plan branch
  // below: that is how a paying customer gets told they have no plan.
  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {getErrorStatus(error) === 403
          ? "You don’t have access to this organization. Switch to another one in the sidebar."
          : "Could not load billing."}
      </p>
    );
  }
  if (isPending) return <BillingNotice>Loading...</BillingNotice>;
  if (!billing.enabled) return <BillingNotSetUp />;

  // Says whose subscription this is. `canManage` mirrors `authorizeReference` in
  // the Stripe plugin config.
  const description = billing.canManage
    ? `Manage the subscription for ${organizationLabel}.`
    : `Only owners and admins of ${organizationLabel} can manage billing.`;

  const { subscription } = billing;

  // Until Better Auth answers. On success it then navigates to Stripe. Shown with
  // `aria-disabled`, because `disabled` would drop the focus.
  const isBusy = upgrade.isPending || portal.isPending;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 ref={headingRef} tabIndex={-1} className="outline-none">
            Subscription
          </h2>
        </CardTitle>
        <CardDescription className="wrap-anywhere">
          {description}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-4">
        {(subscription || !wasRefused) && (
          <div className="flex flex-col gap-1">
            <p className="text-lg font-semibold">
              {formatPlan(subscription?.plan ?? billing.plan)} plan
              {subscription && (
                <>
                  {" "}
                  <span
                    className={cn(
                      "ml-1 inline-flex items-center rounded-full border px-2 py-0.5 align-middle text-xs font-medium",
                      // No tint, which would take the text below 4.5:1
                      subscription.status === "past_due" ||
                        subscription.status === "unpaid"
                        ? "border-destructive/30 text-destructive"
                        : "text-muted-foreground",
                    )}
                  >
                    {subscriptionStatusLabels[subscription.status]}
                  </span>
                </>
              )}
            </p>
            <p className="text-sm text-muted-foreground">
              Current limit: {formatMembers(billing.limits.members)}
            </p>
            {subscription ? (
              <SubscriptionState
                subscription={subscription}
                canManage={billing.canManage}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                No active subscription
              </p>
            )}
          </div>
        )}

        {!wasRefused && billing.offers.length > 0 && (
          <section className="w-full border-t pt-4">
            <h3
              id={offersId}
              className="mb-1 text-sm font-medium text-muted-foreground"
            >
              Available plans
            </h3>
            <ul role="list" className="divide-y" aria-labelledby={offersId}>
              {billing.offers.map(({ plan, limits, trialDays }) => (
                <li
                  key={plan}
                  className="flex flex-col items-start gap-3 py-4 first:pt-3 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex flex-col gap-1">
                    <p className="text-sm font-medium">{formatPlan(plan)}</p>
                    <p className="text-sm text-muted-foreground">
                      Up to {formatMembers(limits.members)}
                    </p>
                    {trialDays !== null && (
                      <p className="text-sm text-muted-foreground">
                        Free for {trialDays} days, then paid
                      </p>
                    )}
                  </div>
                  <Button
                    size="lg"
                    variant="outline"
                    className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                    onClick={() => {
                      if (!isBusy) upgrade.mutate(plan);
                    }}
                    aria-disabled={isBusy}
                    disabled={isSwitching}
                  >
                    {upgrade.isPending && upgrade.variables === plan
                      ? "Opening checkout..."
                      : `Upgrade to ${formatPlan(plan)}`}
                  </Button>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-sm text-muted-foreground">
              Checkout shows the price and any trial before you pay.
            </p>
          </section>
        )}

        {/* The failure arrives after the click, so it needs announcing. */}
        {upgrade.error && <RedirectError error={upgrade.error} />}
        {portal.error && <RedirectError error={portal.error} />}

        {billing.canManage && (subscription || wasRefused) && (
          <Button
            size="lg"
            variant="outline"
            className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            onClick={() => {
              if (!isBusy) portal.mutate();
            }}
            aria-disabled={isBusy}
            disabled={isSwitching}
          >
            {portal.isPending ? "Opening portal..." : "Manage billing"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function RedirectError({ error }: { error: Error }) {
  return (
    <p role="alert" className="text-sm text-destructive">
      {/* An unexpected failure of the API comes without a message */}
      {error.message || "Could not open Stripe. Try again."}
    </p>
  );
}

function formatPlan(plan: string): string {
  return plan.charAt(0).toUpperCase() + plan.slice(1);
}

function formatMembers(count: number): string {
  return `${count} ${count === 1 ? "member" : "members"}`;
}

function formatDate(date: string): string {
  return new Date(date).toLocaleDateString(undefined, { dateStyle: "medium" });
}

/** What happens next with the subscription, and who can change it. */
function SubscriptionState({
  subscription: { plan, status, trialEnd, periodEnd, cancelAt },
  canManage,
}: {
  subscription: Subscription;
  canManage: boolean;
}) {
  const endDate = cancelAt && (
    <p className="text-sm text-muted-foreground">
      Ends on {formatDate(cancelAt)}
    </p>
  );
  const ending = cancelAt && (
    <>
      {endDate}
      <p className="text-sm">
        {canManage
          ? "You can keep the subscription from the billing portal."
          : "An owner or admin can keep the subscription from the billing portal."}
      </p>
    </>
  );

  switch (status) {
    case "active":
      // With a later end, it still renews until then
      return (
        <>
          {periodEnd && (!cancelAt || cancelAt > periodEnd) && (
            <p className="text-sm text-muted-foreground">
              Renews on {formatDate(periodEnd)}
            </p>
          )}
          {ending}
        </>
      );
    case "trialing":
      // Canceled for after the trial, it is still paid until then
      return (
        <>
          {trialEnd && (!cancelAt || cancelAt > trialEnd) && (
            <p className="text-sm text-muted-foreground">
              Trial ends on {formatDate(trialEnd)}, then the paid subscription
              starts
            </p>
          )}
          {ending}
        </>
      );
    case "past_due":
      return (
        <>
          <p className="text-sm text-destructive">
            The last payment did not go through.{" "}
            {canManage
              ? "Settle it in the billing portal"
              : "Ask an owner or admin to settle it in the billing portal"}{" "}
            to keep the {formatPlan(plan)} plan.
          </p>
          {endDate}
        </>
      );
    case "unpaid":
      return (
        <>
          <p className="text-sm text-destructive">
            The subscription is unpaid, so the limits of the Free plan apply.{" "}
            {canManage
              ? "Settle the payment in the billing portal"
              : "Ask an owner or admin to settle the payment in the billing portal"}{" "}
            to get the {formatPlan(plan)} plan back.
          </p>
          {endDate}
        </>
      );
    case "paused":
      return (
        <>
          <p className="text-sm">
            The subscription is paused, so the limits of the Free plan apply.{" "}
            {canManage
              ? "Check it in the billing portal."
              : "Ask an owner or admin to check it in the billing portal."}
          </p>
          {endDate}
        </>
      );
  }
}
