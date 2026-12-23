import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui";
import { createFileRoute, Link } from "@tanstack/react-router";
import { CreditCard, type LucideIcon, Users } from "lucide-react";

import { useOrganizationSwitcher } from "#components/organization";
import { useBillingQuery } from "#lib/queries/billing";
import {
  useActiveOrganizationLabel,
  useMembersQuery,
} from "#lib/queries/organization";
import { type TenantScope, useSessionQuery } from "#lib/queries/session";
import type { FileRoutesByTo } from "#lib/routeTree.gen";

export const Route = createFileRoute("/(app)/")({
  component: Dashboard,
});

function Dashboard() {
  const { data: session } = useSessionQuery();
  const scope = {
    userId: session?.user.id,
    organizationId: session?.session.activeOrganizationId,
  };

  return (
    <div className="@container p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold wrap-anywhere">
          Welcome back{session?.user.name ? `, ${session.user.name}` : ""}
        </h1>
        <p className="wrap-anywhere text-muted-foreground">
          Signed in as {session?.user.email}.
        </p>
      </div>

      {/* Each card owns its query so one failing request degrades a single
          card instead of the page. */}
      <div className="grid grid-cols-1 gap-4 @lg:grid-cols-2">
        <MembersCard scope={scope} />
        <PlanCard scope={scope} />
      </div>
    </div>
  );
}

function MembersCard({ scope }: { scope: TenantScope }) {
  const { data: members, error } = useMembersQuery(scope);
  const organizationLabel = useActiveOrganizationLabel();
  const { organizationsQuery } = useOrganizationSwitcher();

  // "—", not "0": no active organization means no scope to count within, which
  // is not the same as an organization with no members.
  if (!scope.organizationId) {
    return (
      <SummaryCard
        to="/members"
        icon={Users}
        title="Members"
        value="—"
        description={
          !organizationsQuery.data
            ? "No active organization"
            : organizationsQuery.data.length === 0
              ? "Create an organization"
              : "Switch to an organization"
        }
      />
    );
  }

  return (
    <SummaryCard
      to="/members"
      icon={Users}
      title="Members"
      // A failed request must not read as a resolved count, so it says so
      // rather than reusing the pending placeholder.
      value={error ? "Unavailable" : (members?.total ?? "—")}
      description={
        error ? "Could not load members" : `People in ${organizationLabel}`
      }
    />
  );
}

function PlanCard({ scope }: { scope: TenantScope }) {
  const { data: billing, error } = useBillingQuery(scope);

  if (error) {
    return (
      <SummaryCard
        to="/settings"
        icon={CreditCard}
        title="Plan"
        value="Unavailable"
        description="Could not load billing"
      />
    );
  }

  // Withheld until the query resolves: deployments without `STRIPE_*` report
  // `enabled: false`, and a placeholder would claim billing this app does not
  // have. Only a successful response can establish that absence.
  if (!billing?.enabled) return null;

  return (
    <SummaryCard
      to="/settings"
      icon={CreditCard}
      title="Plan"
      value={billing.plan}
      description={
        billing.status ? `Subscription ${billing.status}` : "No subscription"
      }
    />
  );
}

function SummaryCard({
  to,
  icon: Icon,
  title,
  value,
  description,
}: {
  to: keyof FileRoutesByTo;
  icon: LucideIcon;
  title: string;
  value: string | number;
  description: string;
}) {
  return (
    <Link to={to} className="rounded-xl outline-offset-2">
      <Card className="h-full transition-colors hover:bg-accent/50">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">{title}</CardTitle>
          <Icon className="h-4 w-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold capitalize">{value}</div>
          <CardDescription className="wrap-anywhere">
            {description}
          </CardDescription>
        </CardContent>
      </Card>
    </Link>
  );
}
