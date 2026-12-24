import {
  Avatar,
  AvatarFallback,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui";
import { createFileRoute } from "@tanstack/react-router";

import { Invitations, useTenantScope } from "#components/organization";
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
  const scope = useTenantScope();
  const organizationLabel = useActiveOrganizationLabel();

  return (
    <div className="max-w-4xl p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Members</h1>
        <p className="wrap-anywhere text-muted-foreground">
          People with access to {organizationLabel}.
        </p>
      </div>

      <MemberList scope={scope} />
      {/* Keyed, so that a draft or a message does not outlive its organization
          or user. */}
      {session && (
        <Invitations
          key={`${scope.userId}:${scope.organizationId}`}
          user={session.user}
          organizationId={scope.organizationId}
        />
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
          ? "You don’t have access to this organization. Switch to another one in the header."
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

/** The query fetches one page, so say so rather than a count the list can't back up. */
function memberCount(shown: number, total: number): string {
  if (shown < total) return `Showing ${shown} of ${total}`;
  return `${total} member${total === 1 ? "" : "s"}`;
}
