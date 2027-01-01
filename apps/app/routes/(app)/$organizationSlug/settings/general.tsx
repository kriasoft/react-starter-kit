import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { createFileRoute } from "@tanstack/react-router";

import {
  DeleteWorkspaceCard,
  WorkspaceNameCard,
  WorkspaceSlugCard,
  useTenantScope,
} from "#components/workspace";
import { getUiMessage } from "#lib/error-messages";
import { translate } from "#lib/i18n";
import { canManage, hasRole } from "#lib/member-roles";
import {
  useOrganizationLabel,
  useOwnRoleQuery,
} from "#lib/queries/organization";

export const Route = createFileRoute(
  "/(app)/$organizationSlug/settings/general",
)({
  staticData: { title: msg`General` },
  component: General,
});

function General() {
  const { t, i18n } = useLingui();
  const scope = useTenantScope();
  const organizationLabel = useOrganizationLabel(scope);
  // A failed refresh keeps the role, so the cards stay, and with them a draft
  const { data: role, error, isPending } = useOwnRoleQuery(scope);
  const message = error && translate(i18n, getUiMessage(error));

  return (
    <div className="flex max-w-2xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-bold">
          <Trans>General</Trans>
        </h1>
        <p className="wrap-anywhere text-muted-foreground">
          {t`Settings of ${organizationLabel}`}
        </p>
      </div>

      {role === null ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>
            You don’t have access to this workspace. Switch to another one in
            the sidebar.
          </Trans>
        </p>
      ) : (
        message && (
          <p role="alert" className="text-sm text-destructive">
            {t`Could not load your role: ${message}`}
          </p>
        )
      )}

      {isPending && (
        <p className="text-sm text-muted-foreground">
          <Trans>Loading...</Trans>
        </p>
      )}

      {role && (
        <>
          <WorkspaceNameCard scope={scope} canRename={canManage(role)} />
          <WorkspaceSlugCard scope={scope} canChange={canManage(role)} />
          {hasRole(role, "owner") && <DeleteWorkspaceCard scope={scope} />}
        </>
      )}
    </div>
  );
}
