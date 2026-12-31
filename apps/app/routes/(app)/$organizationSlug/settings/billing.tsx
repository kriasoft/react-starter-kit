import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
} from "react";

import { EndSubscription } from "#components/end-subscription";
import { useTenantScope } from "#components/workspace";
import { getErrorStatus } from "#lib/errors";
import { formatDate } from "#lib/format-date";
import { getUiMessage, translate } from "#lib/i18n";
import {
  type BillingInterval,
  billingQueryOptions,
  formatPlan,
  isSubscriptionExistsError,
  type PaidPlan,
  type Subscription,
  subscriptionStatusLabels,
  useBillingPortal,
  useEndSubscription,
  useUpgradeSubscription,
} from "#lib/queries/billing";
import { useOrganizationLabel } from "#lib/queries/organization";
import type { TenantScope } from "#lib/queries/session";

export const Route = createFileRoute(
  "/(app)/$organizationSlug/settings/billing",
)({
  staticData: { title: msg`Billing` },
  component: Billing,
});

function Billing() {
  const { t } = useLingui();
  const scope = useTenantScope();
  const organizationLabel = useOrganizationLabel(scope);

  return (
    <div className="flex max-w-2xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-bold">
          <Trans>Billing</Trans>
        </h1>
        <p className="wrap-anywhere text-muted-foreground">
          {t`Subscription of ${organizationLabel}`}
        </p>
      </div>
      <BillingCard scope={scope} organizationLabel={organizationLabel} />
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
  // anything about it, so the instructions are for developers only, in English.
  if (!import.meta.env.DEV) {
    return (
      <BillingNotice>
        <Trans>Billing is not set up for this app.</Trans>
      </BillingNotice>
    );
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

function BillingCard({
  scope,
  organizationLabel,
}: {
  scope: TenantScope;
  organizationLabel: string;
}) {
  const { t } = useLingui();
  const {
    data: billing,
    isPending,
    error,
  } = useQuery({
    ...billingQueryOptions(scope),
    // Back from Stripe, the page can load before the webhook has arrived, and would
    // go on offering the switch just made. So ask a few more times.
    refetchInterval: ({ state }) =>
      state.data?.enabled && state.dataUpdateCount < 6 && !state.error
        ? 3000
        : false,
  });
  const upgrade = useUpgradeSubscription(scope);
  const portal = useBillingPortal(scope);
  const end = useEndSubscription(scope);

  const router = useRouter();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const offersId = useId();

  // Stripe has a subscription or a pending payment that the database may not have yet.
  // Until it has, the plan is unknown, and another upgrade would be refused too.
  const wasRefused = isSubscriptionExistsError(upgrade.error);

  // A refusal can remove the offers. If one of them had the focus, it is on
  // the body by now, so move it to the heading. Leave a focus that is elsewhere.
  useLayoutEffect(() => {
    if (wasRefused && document.activeElement === document.body) {
      headingRef.current?.focus();
    }
  }, [wasRefused]);

  // Called from `mutate()`, which skips it once this page is gone. While the next page
  // loads, this one is still here, but the location is already where the user is going.
  const openStripe = (url: string, reset: () => void) => {
    const { location, resolvedLocation } = router.state;
    if (location.pathname === resolvedLocation?.pathname) {
      window.location.href = url;
    } else {
      reset(); // They can still come back
    }
  };

  // Back from Stripe can restore the page as it was left, with its buttons busy. A
  // refusal still holds, and without it the button that has the focus would go.
  const handlePageShow = useEffectEvent(
    ({ persisted }: PageTransitionEvent) => {
      if (!persisted) return;
      if (!wasRefused) upgrade.reset();
      portal.reset();
    },
  );
  useEffect(() => {
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  // An unknown subscription must not fall through to the free-plan branch
  // below: that is how a paying customer gets told they have no plan.
  // Not while the dialog waits, or offers to try again: nothing else could tell the
  // user whether the subscription has ended.
  const shouldKeepEndDialog = billing && (end.isPending || end.isError);
  if (error && (!shouldKeepEndDialog || getErrorStatus(error) === 403)) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {getErrorStatus(error) === 403
          ? t`You don’t have access to this workspace. Switch to another one in the sidebar.`
          : end.isSuccess
            ? t`The subscription has ended, but its new state could not be loaded. Reload the page.`
            : t`Could not load billing.`}
      </p>
    );
  }
  if (isPending) {
    return (
      <BillingNotice>
        <Trans>Loading...</Trans>
      </BillingNotice>
    );
  }
  if (!billing.enabled) return <BillingNotSetUp />;

  const { subscription } = billing;
  const planName = formatPlan(subscription?.plan ?? billing.plan);
  const memberLimit = billing.limits.members;
  const isPlanKnown = subscription !== null || !wasRefused;
  const hasOffers = isPlanKnown && billing.offers.length > 0;
  const canOpenPortal =
    billing.canManage && (subscription !== null || wasRefused);

  // Also after a success, until the browser has left for Stripe: another upgrade
  // would expire the checkout that is opening
  const isOpeningOffer = upgrade.isPending || upgrade.isSuccess;
  const isOpeningPortal = portal.isPending || portal.isSuccess;
  const isBusy = isOpeningOffer || isOpeningPortal;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 ref={headingRef} tabIndex={-1} className="outline-none">
            <Trans>Subscription</Trans>
          </h2>
        </CardTitle>
        {/* `canManage` mirrors `authorizeReference` in the Stripe plugin config */}
        {!billing.canManage && (
          <CardDescription>
            <Trans>Only owners and admins can manage billing.</Trans>
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className="@container flex flex-col gap-4">
        {/* Mounted before the message, or it is not announced */}
        <output
          // Explicit, or the closing dialog hides it from screen readers
          aria-live="polite"
          className={end.isSuccess && !subscription ? "text-sm" : "sr-only"}
        >
          {end.isSuccess && !subscription && t`The subscription has ended.`}
        </output>

        {isPlanKnown && (
          <div className="flex flex-col gap-1">
            <p className="text-lg font-semibold">
              <Trans>{planName} plan</Trans>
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
                    {t(subscriptionStatusLabels[subscription.status])}
                  </span>
                </>
              )}
            </p>
            <p className="text-sm text-muted-foreground">
              <Plural
                value={memberLimit}
                one="Current limit: # member"
                other="Current limit: # members"
              />
            </p>
            {subscription?.interval && (
              <p className="text-sm text-muted-foreground">
                {t(intervalLabels[subscription.interval])}
              </p>
            )}
            {subscription ? (
              <SubscriptionState
                subscription={subscription}
                canManage={billing.canManage}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                <Trans>No active subscription</Trans>
              </p>
            )}
          </div>
        )}

        {hasOffers && (
          <section className="border-t pt-4">
            <h3
              id={offersId}
              className="mb-2 text-sm font-medium text-muted-foreground"
            >
              {subscription ? t`Switch plan` : t`Available plans`}
            </h3>
            {subscription?.status === "trialing" && (
              <p className="text-sm">
                <Trans>
                  Switching can end the trial, and payment is then due right
                  away.
                </Trans>
              </p>
            )}
            <ul role="list" className="divide-y" aria-labelledby={offersId}>
              {billing.offers.map((offer) => {
                const offerName = formatPlan(offer.plan);
                const offerLimit = offer.limits.members;
                const { trialDays } = offer;
                return (
                  <li
                    key={offer.plan}
                    className="flex flex-col items-start gap-3 py-4 last:pb-0 @md:flex-row @md:justify-between @md:gap-6"
                  >
                    <div className="flex flex-col gap-1">
                      <p className="text-sm font-medium">
                        {offer.plan === subscription?.plan
                          ? t(intervalLabels[offer.intervals[0]])
                          : offerName}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {offer.plan === subscription?.plan ? (
                          t`Stays on ${offerName}`
                        ) : (
                          <Plural
                            value={offerLimit}
                            one="Up to # member"
                            other="Up to # members"
                          />
                        )}
                      </p>
                      {trialDays !== null && (
                        <p className="text-sm text-muted-foreground">
                          <Plural
                            value={trialDays}
                            one="Free for # day, then paid"
                            other="Free for # days, then paid"
                          />
                        </p>
                      )}
                      {offer.wouldExceedMemberLimit && (
                        <p className="text-sm">
                          <Trans>
                            You have more members than {offerName} includes.
                            Everyone stays, but nobody can join until there is
                            room.
                          </Trans>
                        </p>
                      )}
                    </div>
                    <div className="flex w-full shrink-0 flex-col gap-2 @md:w-56">
                      {offer.intervals.map((interval) => (
                        <StripeButton
                          key={interval}
                          isBusy={isBusy}
                          onClick={() => {
                            portal.reset(); // Its error is outdated
                            upgrade.mutate(
                              { plan: offer.plan, interval },
                              {
                                onSuccess: (url) =>
                                  openStripe(url, upgrade.reset),
                              },
                            );
                          }}
                        >
                          {isOpeningOffer &&
                          upgrade.variables.plan === offer.plan &&
                          upgrade.variables.interval === interval
                            ? subscription
                              ? t`Opening portal...`
                              : t`Opening checkout...`
                            : t(getOfferLabel(offer, interval, subscription))}
                        </StripeButton>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="mt-4 text-sm text-muted-foreground">
              {subscription
                ? t`Stripe shows the price before you confirm.`
                : t`Checkout shows the price and any trial before you pay.`}
            </p>
          </section>
        )}

        {/* The failure arrives after the click, so it needs announcing. */}
        {upgrade.error && <RedirectError error={upgrade.error} />}

        <div
          className={cn(
            "flex flex-col gap-2 empty:hidden @md:flex-row",
            hasOffers && canOpenPortal && "border-t pt-4",
          )}
        >
          {canOpenPortal && (
            <StripeButton
              isBusy={isBusy}
              onClick={() => {
                if (!wasRefused) upgrade.reset(); // A refusal still holds
                portal.mutate(undefined, {
                  onSuccess: (url) => openStripe(url, portal.reset),
                });
              }}
            >
              {isOpeningPortal ? t`Opening portal...` : t`Manage billing`}
            </StripeButton>
          )}
          {/* Not in the condition: its dialog outlives the subscription */}
          <EndSubscription
            subscription={subscription}
            organizationLabel={organizationLabel}
            end={end}
            isBusy={isBusy}
            onEnded={upgrade.reset} // A refusal was about this subscription
            headingRef={headingRef}
          />
        </div>
        {canOpenPortal && portal.error && (
          <RedirectError error={portal.error} />
        )}
      </CardContent>
    </Card>
  );
}

const intervalLabels = {
  month: msg`Monthly billing`,
  year: msg`Annual billing`,
} as const;

function getOfferLabel(
  { plan, intervals }: { plan: PaidPlan; intervals: BillingInterval[] },
  interval: BillingInterval,
  subscription: Subscription | null,
): MessageDescriptor {
  const isAnnual = interval === "year";
  if (plan === subscription?.plan) {
    return isAnnual
      ? msg`Switch to annual billing`
      : msg`Switch to monthly billing`;
  }

  const planName = formatPlan(plan);
  if (intervals.length === 1) {
    return subscription
      ? msg`Switch to ${planName}`
      : msg`Upgrade to ${planName}`;
  }
  if (isAnnual) {
    return subscription
      ? msg`Switch to ${planName} annual`
      : msg`Upgrade to ${planName} annual`;
  }
  return subscription
    ? msg`Switch to ${planName} monthly`
    : msg`Upgrade to ${planName} monthly`;
}

function StripeButton({
  isBusy,
  onClick,
  children,
}: {
  isBusy: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      size="lg"
      variant="outline"
      className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
      onClick={() => {
        if (!isBusy) onClick();
      }}
      // Not `disabled`, which would drop the focus
      aria-disabled={isBusy}
    >
      {children}
    </Button>
  );
}

function RedirectError({ error }: { error: Error }) {
  const { t, i18n } = useLingui();

  return (
    <p role="alert" className="text-sm text-destructive">
      {/* An unexpected failure of the API comes without a message */}
      {translate(i18n, getUiMessage(error)) ||
        t`Could not open Stripe. Try again.`}
    </p>
  );
}

/** What happens next with the subscription, and who can change it. */
function SubscriptionState({
  subscription: {
    plan,
    status,
    trialEnd,
    periodEnd,
    cancelAt,
    isChangeScheduled,
  },
  canManage,
}: {
  subscription: Subscription;
  canManage: boolean;
}) {
  const { t, i18n } = useLingui();
  const planName = formatPlan(plan);
  const freePlanName = formatPlan("free");
  const endDate = cancelAt && formatDate(i18n, cancelAt);
  const renewalDate = periodEnd && formatDate(i18n, periodEnd);
  const trialEndDate = trialEnd && formatDate(i18n, trialEnd);

  const endsOn = cancelAt && (
    <p className="text-sm text-muted-foreground">
      <Trans>Ends on {endDate}</Trans>
    </p>
  );
  const endsOnWithHint = cancelAt && (
    <>
      {endsOn}
      <p className="text-sm">
        {canManage
          ? t`You can keep the subscription from the billing portal, and then switch plans here.`
          : t`An owner or admin can keep the subscription from the billing portal.`}
      </p>
    </>
  );

  const scheduledChange = isChangeScheduled && (
    <p className="text-sm">
      {canManage
        ? t`A change to the subscription is scheduled. Check it in the billing portal.`
        : t`A change to the subscription is scheduled. An owner or admin can check it in the billing portal.`}
    </p>
  );

  switch (status) {
    case "active":
      // With a later end, it still renews until then. A scheduled change can come with
      // the renewal, so leave the date to the portal.
      return (
        <>
          {periodEnd &&
            !isChangeScheduled &&
            (!cancelAt || cancelAt > periodEnd) && (
              <p className="text-sm text-muted-foreground">
                <Trans>Renews on {renewalDate}</Trans>
              </p>
            )}
          {endsOnWithHint}
          {scheduledChange}
        </>
      );
    case "trialing":
      // Canceled for after the trial, it is still paid until then
      return (
        <>
          {trialEnd && (!cancelAt || cancelAt > trialEnd) && (
            <p className="text-sm text-muted-foreground">
              <Trans>
                Trial ends on {trialEndDate}, then the paid subscription starts
              </Trans>
            </p>
          )}
          {endsOnWithHint}
          {scheduledChange}
        </>
      );
    case "past_due":
      return (
        <>
          <p className="text-sm text-destructive">
            {canManage
              ? t`The last payment did not go through. Settle it in the billing portal to keep the ${planName} plan.`
              : t`The last payment did not go through. Ask an owner or admin to settle it in the billing portal to keep the ${planName} plan.`}
          </p>
          {endsOn}
        </>
      );
    case "unpaid":
      return (
        <>
          <p className="text-sm text-destructive">
            {canManage
              ? t`The subscription is unpaid, so the limits of the ${freePlanName} plan apply. Settle the payment in the billing portal to get the ${planName} plan back.`
              : t`The subscription is unpaid, so the limits of the ${freePlanName} plan apply. Ask an owner or admin to settle the payment in the billing portal to get the ${planName} plan back.`}
          </p>
          {endsOn}
        </>
      );
    case "paused":
      return (
        <>
          <p className="text-sm">
            {canManage
              ? t`The subscription is paused, so the limits of the ${freePlanName} plan apply. Check it in the billing portal.`
              : t`The subscription is paused, so the limits of the ${freePlanName} plan apply. Ask an owner or admin to check it in the billing portal.`}
          </p>
          {endsOn}
        </>
      );
  }
}
