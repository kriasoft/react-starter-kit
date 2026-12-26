import { createFileRoute } from "@tanstack/react-router";
import { Fragment } from "react";

import {
  DeleteOrganizationCard,
  OrganizationNameCard,
  useTenantScope,
} from "#components/organization";
import { authConfig } from "#lib/auth-config";
import { canManage, hasRole } from "#lib/member-roles";
import {
  useActiveOrganizationLabel,
  useMemberRoleQuery,
} from "#lib/queries/organization";

export const Route = createFileRoute("/(app)/settings/general")({
  staticData: { title: "General" },
  component: General,
});

function General() {
  const scope = useTenantScope();
  const organizationLabel = useActiveOrganizationLabel();
  // A failed refresh keeps the role, so the cards stay, and with them a draft
  const { data: role, error, isPending } = useMemberRoleQuery(scope);

  return (
    <div className="flex max-w-2xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-bold">General</h1>
        <p className="wrap-anywhere text-muted-foreground">
          Settings of {organizationLabel}.
        </p>
      </div>

      {role === null ? (
        <p role="alert" className="text-sm text-destructive">
          You don’t have access to this organization. Switch to another one in
          the sidebar.
        </p>
      ) : (
        error && (
          <p role="alert" className="text-sm text-destructive">
            Could not load your role:{" "}
            {error.message || authConfig.errors.genericError}
          </p>
        )
      )}

      {isPending && <p className="text-sm text-muted-foreground">Loading...</p>}

      {/* Keyed, so that a draft or an open dialog does not outlive its
          organization or user. */}
      {role && (
        <Fragment key={`${scope.userId}:${scope.organizationId}`}>
          <OrganizationNameCard scope={scope} canRename={canManage(role)} />
          {hasRole(role, "owner") && <DeleteOrganizationCard scope={scope} />}
        </Fragment>
      )}
    </div>
  );
}
