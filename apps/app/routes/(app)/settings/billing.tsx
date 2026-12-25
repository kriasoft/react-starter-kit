import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";

import {
  useOrganizationSwitcher,
  useTenantScope,
} from "#components/organization";
import { getErrorStatus } from "#lib/errors";
import {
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

  // An unknown subscription must not fall through to the free-plan branch
  // below: that is how a paying customer gets told they have no plan.
  if (error) {
    return (
      <BillingNotice>
        {getErrorStatus(error) === 403
          ? "You don’t have access to this organization. Switch to another one in the sidebar."
          : "Could not load billing."}
      </BillingNotice>
    );
  }
  if (isPending) return <BillingNotice>Loading...</BillingNotice>;
  if (!billing.enabled) return <BillingNotSetUp />;

  // Says whose subscription this is. `canManage` mirrors `authorizeReference` in
  // the Stripe plugin config.
  const description = billing.canManage
    ? `Manage the subscription for ${organizationLabel}.`
    : `Only owners and admins of ${organizationLabel} can manage billing.`;

  const hasSubscription =
    billing.status === "active" || billing.status === "trialing";
  const isCanceling = hasSubscription && billing.cancelAtPeriodEnd;

  // Until Better Auth answers. On success it then navigates to Stripe.
  const redirecting = upgrade.isPending || portal.isPending;
  // While switching, they would still act for the organization being left.
  const isLocked = redirecting || isSwitching;
  const redirectError = upgrade.error ?? portal.error;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Subscription</h2>
        </CardTitle>
        <CardDescription className="wrap-anywhere">
          {description}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-4">
        {hasSubscription ? (
          <>
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium">
                <span className="capitalize">{billing.plan}</span> plan
                <span className="ml-2 text-xs text-muted-foreground">
                  ({billing.status})
                </span>
              </p>
              {billing.periodEnd && (
                <p className="text-sm text-muted-foreground">
                  {isCanceling ? "Access until" : "Renews on"}{" "}
                  {new Date(billing.periodEnd).toLocaleDateString()}
                </p>
              )}
              {isCanceling && (
                <p className="text-sm">
                  The subscription will not renew.{" "}
                  {billing.canManage
                    ? "You can restore it from the billing portal."
                    : "An owner or admin can restore it from the billing portal."}
                </p>
              )}
            </div>
            {billing.canManage && (
              <Button
                variant="outline"
                onClick={() => portal.mutate()}
                disabled={isLocked}
              >
                Manage Billing
              </Button>
            )}
          </>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium">Free plan</p>
              <p className="text-sm text-muted-foreground">
                No active subscription
              </p>
            </div>
            {billing.canManage && (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  onClick={() => upgrade.mutate("starter")}
                  disabled={isLocked}
                >
                  Upgrade to Starter
                </Button>
                <Button
                  onClick={() => upgrade.mutate("pro")}
                  disabled={isLocked}
                >
                  Upgrade to Pro
                </Button>
              </div>
            )}
          </div>
        )}

        {/* The failure arrives after the click, so it needs announcing. */}
        {redirectError && (
          <p role="alert" className="text-sm text-destructive">
            {redirectError.message}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
