import { Card } from "@repo/ui";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronRight, CreditCard, Users } from "lucide-react";
import type { ReactNode } from "react";

import {
  OrganizationAvatar,
  useOrganizationSwitcher,
  useTenantScope,
} from "#components/organization";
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
  staticData: { title: "Dashboard" },
  component: Dashboard,
});

function Dashboard() {
  const { data: session } = useSessionQuery();
  const scope = useTenantScope();

  return (
    <div className="flex max-w-2xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-bold wrap-anywhere">
          Welcome{session?.user.name ? `, ${session.user.name}` : ""}
        </h1>
        <p className="wrap-anywhere text-muted-foreground">
          Signed in as {session?.user.email}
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
  const { receivedInvitations, listedOrganizations } =
    useOrganizationSwitcher();
  if (receivedInvitations.length === 0) return null;

  return (
    <Card className="overflow-hidden py-0">
      <ul role="list" aria-label="Invitations" className="divide-y">
        {receivedInvitations.map(({ id, organization }) => (
          <SummaryRow
            key={id}
            to="/invite/$invitationId"
            params={{ invitationId: id }}
            icon={<OrganizationAvatar name={organization.name} />}
            title={`Join ${getOrganizationLabel(organization, listedOrganizations)}`}
            value={<span className="text-sm font-medium">Review</span>}
            description="You’ve been invited"
          />
        ))}
      </ul>
    </Card>
  );
}

function MembersRow({ scope }: { scope: TenantScope }) {
  const { organizationSlug } = Route.useParams();
  const { data: members, error } = useMembersQuery(scope);
  const organizationLabel = useOrganizationLabel(scope);
  const isUnavailable = error !== null || members === null;

  return (
    <SummaryRow
      to="/$organizationSlug/settings/members"
      params={{ organizationSlug }}
      icon={<Users className="size-4" />}
      title="Members"
      // A failed request must not read as a resolved count, so it says so
      // rather than reusing the pending placeholder.
      value={isUnavailable ? "Unavailable" : (members?.total ?? "—")}
      description={
        isUnavailable
          ? "Could not load members"
          : `People in ${organizationLabel}`
      }
    />
  );
}

function PlanRow({ scope }: { scope: TenantScope }) {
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
        title="Plan"
        value="Unavailable"
        description="Could not load billing"
      />
    );
  }

  // No placeholder: it would claim billing that this app may not have
  if (!billing) return null;

  return (
    <SummaryRow
      to="/$organizationSlug/settings/billing"
      params={{ organizationSlug }}
      icon={<CreditCard className="size-4" />}
      title="Plan"
      value={formatPlan(billing.plan)}
      description={
        billing.subscription
          ? `Subscription: ${subscriptionStatusLabels[billing.subscription.status]}`
          : "No active subscription"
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
