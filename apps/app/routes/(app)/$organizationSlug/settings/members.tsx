import { createFileRoute } from "@tanstack/react-router";

import {
  Invitations,
  MemberList,
  useTenantScope,
} from "#components/organization";
import { useOrganizationLabel } from "#lib/queries/organization";
import { useSessionQuery } from "#lib/queries/session";

export const Route = createFileRoute(
  "/(app)/$organizationSlug/settings/members",
)({
  staticData: { title: "Members" },
  component: Members,
});

function Members() {
  const { data: session } = useSessionQuery();
  const scope = useTenantScope();
  const organizationLabel = useOrganizationLabel(scope);

  return (
    <div className="flex max-w-2xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-bold">Members</h1>
        <p className="wrap-anywhere text-muted-foreground">
          People with access to {organizationLabel}.
        </p>
      </div>

      <MemberList scope={scope} />
      {session && (
        <Invitations
          user={session.user}
          organizationId={scope.organizationId}
        />
      )}
    </div>
  );
}
