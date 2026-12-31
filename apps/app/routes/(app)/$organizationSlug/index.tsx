import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Card } from "@repo/ui";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronRight, CreditCard, Users } from "lucide-react";
import type { ReactNode } from "react";

import {
  WorkspaceAvatar,
  useWorkspaceSwitcher,
  useTenantScope,
} from "#components/workspace";
import { getOrganizationLabel } from "#lib/organization-names";
import {
  formatPlan,
  subscriptionStatusLabels,
  useBillingQuery,
} from "#lib/queries/billing";
import {
  useMembersQuery,
  useOrganizationLabel,
} from "#lib/queries/organization";
import { type TenantScope, useSessionQuery } from "#lib/queries/session";

export const Route = createFileRoute("/(app)/$organizationSlug/")({
  staticData: { title: msg`Dashboard` },
  component: Dashboard,
});

function Dashboard() {
  const { t } = useLingui();
  const { data: session } = useSessionQuery();
  const name = session?.user.name;
  const email = session?.user.email;
  const scope = useTenantScope();

  return (
    <div className="flex max-w-2xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-bold wrap-anywhere">
          {name ? t`Welcome, ${name}` : t`Welcome`}
        </h1>
        <p className="wrap-anywhere text-muted-foreground">
          <Trans>Signed in as {email}</Trans>
        </p>
      </div>

      <ReceivedInvitations />

      {/* Each row owns its query so one failing request degrades a single row
          instead of the page. */}
      <Card className="overflow-hidden py-0">
        <ul role="list" className="divide-y">
          <MembersRow scope={scope} />
          <PlanRow scope={scope} />
        </ul>
      </Card>
    </div>
  );
}

/** Here too, because whoever has one organization rarely opens the switcher. */
function ReceivedInvitations() {
  const { t } = useLingui();
  const { receivedInvitations, listedOrganizations } = useWorkspaceSwitcher();
  if (receivedInvitations.length === 0) return null;

  return (
    <Card className="overflow-hidden py-0">
      <ul role="list" aria-label={t`Invitations`} className="divide-y">
        {receivedInvitations.map(({ id, organization }) => {
          const organizationLabel = getOrganizationLabel(
            organization,
            listedOrganizations,
          );
          return (
            <SummaryRow
              key={id}
              to="/invite/$invitationId"
              params={{ invitationId: id }}
              icon={<WorkspaceAvatar name={organization.name} />}
              title={t`Join ${organizationLabel}`}
              value={
                <span className="text-sm font-medium">
                  <Trans>Review</Trans>
                </span>
              }
              description={t`You’ve been invited`}
            />
          );
        })}
      </ul>
    </Card>
  );
}

function MembersRow({ scope }: { scope: TenantScope }) {
  const { t } = useLingui();
  const { organizationSlug } = Route.useParams();
  const { data: members, error } = useMembersQuery(scope);
  const organizationLabel = useOrganizationLabel(scope);
  const isUnavailable = error !== null || members === null;

  return (
    <SummaryRow
      to="/$organizationSlug/settings/members"
      params={{ organizationSlug }}
      icon={<Users className="size-4" />}
      title={t`Members`}
      // A failed request must not read as a resolved count, so it says so
      // rather than reusing the pending placeholder.
      value={isUnavailable ? t`Unavailable` : (members?.total ?? "—")}
      description={
        isUnavailable
          ? t`Could not load members`
          : t`People in ${organizationLabel}`
      }
    />
  );
}

function PlanRow({ scope }: { scope: TenantScope }) {
  const { t } = useLingui();
  const { organizationSlug } = Route.useParams();
  const { data: billing, error } = useBillingQuery(scope);

  // Off without `STRIPE_*`. Checked before the error, because a failed refetch does
  // not take that answer back.
  if (billing?.enabled === false) return null;
  if (error) {
    return (
      <SummaryRow
        to="/$organizationSlug/settings/billing"
        params={{ organizationSlug }}
        icon={<CreditCard className="size-4" />}
        title={t`Plan`}
        value={t`Unavailable`}
        description={t`Could not load billing`}
      />
    );
  }

  // No placeholder: it would claim billing that this app may not have
  if (!billing) return null;

  const { subscription } = billing;
  const status =
    subscription && t(subscriptionStatusLabels[subscription.status]);

  return (
    <SummaryRow
      to="/$organizationSlug/settings/billing"
      params={{ organizationSlug }}
      icon={<CreditCard className="size-4" />}
      title={t`Plan`}
      value={formatPlan(billing.plan)}
      description={
        status ? t`Subscription: ${status}` : t`No active subscription`
      }
    />
  );
}

/** Each destination with its own params, which `LinkProps` would not check. */
type SummaryRowLink =
  | {
      to:
        | "/$organizationSlug/settings/members"
        | "/$organizationSlug/settings/billing";
      params: { organizationSlug: string };
    }
  | { to: "/invite/$invitationId"; params: { invitationId: string } };

function SummaryRow({
  icon,
  title,
  value,
  description,
  ...link
}: SummaryRowLink & {
  icon: ReactNode;
  title: string;
  value: ReactNode;
  description: string;
}) {
  return (
    <li className="group/row">
      <Link
        {...link}
        // Rounded like the card, which would clip the focus ring
        className="flex items-center gap-4 px-4 py-4 outline-hidden transition-colors hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset group-first/row:rounded-t-xl group-last/row:rounded-b-xl sm:px-6"
      >
        {/* Centered in the width of an icon, so that the titles of all cards align */}
        <span className="flex w-4 shrink-0 justify-center text-muted-foreground">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium wrap-anywhere">
            {title}
          </span>
          <span className="block text-sm wrap-anywhere text-muted-foreground">
            {description}
          </span>
        </span>
        <span className="font-semibold">{value}</span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}
