import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Label,
  ToggleGroup,
  ToggleGroupItem,
} from "@repo/ui";
import { createFileRoute } from "@tanstack/react-router";
import {
  CreditCard,
  type LucideIcon,
  Monitor,
  Moon,
  Palette,
  Sun,
} from "lucide-react";
import { Fragment, useId } from "react";

import { PasskeysCard, ProfileCard, SessionsCard } from "#components/account";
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
import { type TenantScope, useSessionQuery } from "#lib/queries/session";
import { type ThemePreference, useTheme } from "#lib/theme";

export const Route = createFileRoute("/(app)/settings")({
  component: Settings,
});

function Settings() {
  const scope = useTenantScope();
  const { data: session } = useSessionQuery();

  return (
    <div className="max-w-4xl p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Settings</h1>
      </div>

      <div className="grid gap-6">
        {/* Keyed, so that drafts and messages do not outlive an account change
            in another tab. */}
        {session && (
          <Fragment key={session.user.id}>
            <ProfileCard user={session.user} />
            <PasskeysCard user={session.user} />
            <SessionsCard user={session.user} />
          </Fragment>
        )}

        {/* Keyed, so that a failed checkout does not outlive its organization
            when another tab switches. */}
        <BillingCard
          key={`${scope.userId}:${scope.organizationId}`}
          scope={scope}
        />

        <AppearanceCard />
      </div>
    </div>
  );
}

/** Billing chrome without a claim about the subscription. */
function BillingNotice({ children }: { children: string }) {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <CreditCard className="h-5 w-5" />
          <CardTitle>
            <h2>Billing</h2>
          </CardTitle>
        </div>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-muted-foreground">{children}</p>
      </CardContent>
    </Card>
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
          ? "You don’t have access to this organization. Switch to another one in the header."
          : "Could not load billing."}
      </BillingNotice>
    );
  }
  if (isPending) return <BillingNotice>Loading...</BillingNotice>;
  if (!billing.enabled) return null;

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
        <div className="flex items-center gap-2">
          <CreditCard className="h-5 w-5" />
          <CardTitle>
            <h2>Billing</h2>
          </CardTitle>
        </div>
        <CardDescription className="wrap-anywhere">
          {description}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {hasSubscription ? (
          <>
            <div className="space-y-1">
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
                <p className="text-sm text-amber-600">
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
          <div className="space-y-3">
            <div className="space-y-1">
              <p className="text-sm font-medium">Free plan</p>
              <p className="text-sm text-muted-foreground">No subscription</p>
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

const THEME_OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  icon: LucideIcon;
}> = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

function AppearanceCard() {
  const { preference, setPreference } = useTheme();
  const themeLabelId = useId();

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <Palette className="h-5 w-5" />
          <CardTitle>
            <h2>Appearance</h2>
          </CardTitle>
        </div>
        <CardDescription>
          Customize the look and feel of the application.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            {/* Not a <label>: it names a radiogroup, which htmlFor can't target. */}
            <Label asChild>
              <span id={themeLabelId}>Theme</span>
            </Label>
            <p className="text-sm text-muted-foreground">
              Choose light, dark, or follow your OS setting.
            </p>
          </div>
          {/* type="single" brings radiogroup semantics and arrow keys, so no
              keyboard handling here. It emits "" when the active item is
              toggled off, which the lookup below ignores. */}
          <ToggleGroup
            type="single"
            value={preference}
            onValueChange={(value) => {
              const option = THEME_OPTIONS.find((o) => o.value === value);
              if (option) setPreference(option.value);
            }}
            aria-labelledby={themeLabelId}
            className="shrink-0 rounded-lg border bg-muted p-1"
          >
            {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
              <ToggleGroupItem
                key={value}
                value={value}
                aria-label={label}
                title={label}
                className="size-9 data-[state=on]:bg-background data-[state=on]:shadow-sm"
              >
                <Icon className="h-4 w-4" />
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      </CardContent>
    </Card>
  );
}
