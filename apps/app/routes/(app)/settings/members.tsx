import { createFileRoute } from "@tanstack/react-router";
import { Fragment } from "react";

import {
  Invitations,
  MemberList,
  useTenantScope,
} from "#components/organization";
import { useActiveOrganizationLabel } from "#lib/queries/organization";
import { useSessionQuery } from "#lib/queries/session";

export const Route = createFileRoute("/(app)/settings/members")({
  staticData: { title: "Members" },
  component: Members,
});

function Members() {
  const { data: session } = useSessionQuery();
  const scope = useTenantScope();
  const organizationLabel = useActiveOrganizationLabel();

  return (
    <div className="flex max-w-2xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-bold">Members</h1>
        <p className="wrap-anywhere text-muted-foreground">
          People with access to {organizationLabel}.
        </p>
      </div>

      {/* Keyed, so that a draft or a message does not outlive its organization
          or user. */}
      <Fragment key={`${scope.userId}:${scope.organizationId}`}>
        <MemberList scope={scope} />
        {session && (
          <Invitations
            user={session.user}
            organizationId={scope.organizationId}
          />
        )}
      </Fragment>
    </div>
  );
}
