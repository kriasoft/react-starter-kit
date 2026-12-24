import {
  Avatar,
  AvatarFallback,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@repo/ui";
import { createFileRoute } from "@tanstack/react-router";

import { Invitations, useOrganizationSwitcher } from "#components/organization";
import { getErrorStatus } from "#lib/errors";
import {
  useActiveOrganizationLabel,
  useMembersQuery,
} from "#lib/queries/organization";
import { type TenantScope, useSessionQuery } from "#lib/queries/session";

export const Route = createFileRoute("/(app)/members")({
  component: Members,
});

function Members() {
  const { data: session } = useSessionQuery();
  const organizationId = session?.session?.activeOrganizationId;
  const organizationLabel = useActiveOrganizationLabel();

  return (
    <div className="max-w-4xl p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Members</h1>
        {organizationId && (
          <p className="wrap-anywhere text-muted-foreground">
            People with access to {organizationLabel}.
          </p>
        )}
      </div>

      {organizationId ? (
        <>
          <MemberList scope={{ userId: session?.user.id, organizationId }} />
          {/* Keyed, so that a draft or a message does not outlive its
              organization or user. */}
          <Invitations
            key={`${session.user.id}:${organizationId}`}
            user={session.user}
            organizationId={organizationId}
          />
        </>
      ) : (
        <PersonalAccount />
      )}
    </div>
  );
}

function MemberList({ scope }: { scope: TenantScope }) {
  const { data, isPending, error } = useMembersQuery(scope);

  if (isPending) {
    return <p className="text-sm text-muted-foreground">Loading members...</p>;
  }

  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {getErrorStatus(error) === 403
          ? "You don’t have access to this organization. Switch to another account in the header."
          : `Could not load members: ${error.message}`}
      </p>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Team</h2>
        </CardTitle>
        <CardDescription>
          {memberCount(data.members.length, data.total)}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {data.members.map(({ id, role, user }) => {
            const name = user.name?.trim();
            const displayName = name || user.email;

            return (
              <li key={id} className="flex items-center gap-4 py-3">
                <Avatar aria-hidden>
                  <AvatarFallback>
                    {Array.from(displayName)[0]?.toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{displayName}</p>
                  {name && (
                    <p className="truncate text-xs text-muted-foreground">
                      {user.email}
                    </p>
                  )}
                </div>
                <span className="text-xs capitalize text-muted-foreground">
                  {role}
                </span>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

/**
 * Sign-up does not create an organization, so for a new user this is the entry
 * point into the multi-tenant layer.
 */
function PersonalAccount() {
  const {
    organizationsQuery,
    organizations,
    isSwitching,
    isMenuOpen,
    openMenu,
    openCreateDialog,
  } = useOrganizationSwitcher();

  // Which of the two states applies is unknown without the list. The header
  // offers the retry.
  if (organizationsQuery.isPending) {
    return <p className="text-sm text-muted-foreground">Loading...</p>;
  }
  if (!organizationsQuery.data) {
    return (
      <p className="text-sm text-muted-foreground">
        You’re in your personal account.
      </p>
    );
  }

  const hasNoOrganizations = organizations.length === 0;

  return (
    <Empty className="rounded-xl border border-solid bg-card shadow-sm">
      <EmptyHeader>
        <EmptyTitle>
          <h2>
            {hasNoOrganizations
              ? "No organization yet"
              : "You’re in your personal account"}
          </h2>
        </EmptyTitle>
        <EmptyDescription>
          {hasNoOrganizations
            ? "Create an organization to work with other people."
            : "Switch to an organization to see its members."}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button
          size="lg"
          className="max-sm:h-11"
          disabled={isSwitching}
          aria-haspopup={hasNoOrganizations ? "dialog" : "menu"}
          aria-expanded={hasNoOrganizations ? undefined : isMenuOpen}
          onClick={({ currentTarget }) =>
            hasNoOrganizations
              ? openCreateDialog(currentTarget)
              : openMenu(currentTarget)
          }
        >
          {hasNoOrganizations ? "Create organization" : "Switch organization"}
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/** The query fetches one page, so say so rather than a count the list can't back up. */
function memberCount(shown: number, total: number): string {
  if (shown < total) return `Showing ${shown} of ${total}`;
  return `${total} member${total === 1 ? "" : "s"}`;
}
