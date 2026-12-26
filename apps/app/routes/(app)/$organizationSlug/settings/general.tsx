import { createFileRoute } from "@tanstack/react-router";

import {
  DeleteOrganizationCard,
  OrganizationNameCard,
  OrganizationSlugCard,
  useTenantScope,
} from "#components/organization";
import { authConfig } from "#lib/auth-config";
import { canManage, hasRole } from "#lib/member-roles";
import {
  useOrganizationLabel,
  useOwnRoleQuery,
} from "#lib/queries/organization";

export const Route = createFileRoute(
  "/(app)/$organizationSlug/settings/general",
)({
  staticData: { title: "General" },
  component: General,
});

function General() {
  const scope = useTenantScope();
  const organizationLabel = useOrganizationLabel(scope);
  // A failed refresh keeps the role, so the cards stay, and with them a draft
  const { data: role, error, isPending } = useOwnRoleQuery(scope);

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

      {role && (
        <>
          <OrganizationNameCard scope={scope} canRename={canManage(role)} />
          <OrganizationSlugCard scope={scope} canChange={canManage(role)} />
          {hasRole(role, "owner") && <DeleteOrganizationCard scope={scope} />}
        </>
      )}
    </div>
  );
}
