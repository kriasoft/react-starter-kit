import { getOrganizationSlugError } from "@repo/shared";
import { createFileRoute, redirect } from "@tanstack/react-router";

import { canEnterApp, loadOrganizations } from "#lib/guards";
import { findLastOrganization } from "#lib/last-organization";

/**
 * Opens the organization the user opened last. If its slug breaks the rule, opens the
 * settings where it can be changed: the dashboard of `login` would be the login page,
 * which leads back here, forever. See docs/adr/0020-organization-urls.md.
 */
export const Route = createFileRoute("/(app)/")({
  beforeLoad: async (args) => {
    const { userId, organizations } = await loadOrganizations(
      args,
      canEnterApp,
    );
    const organization = findLastOrganization(userId, organizations);
    throw organization
      ? redirect({
          to: getOrganizationSlugError(organization.slug)
            ? "/$organizationSlug/settings/general"
            : "/$organizationSlug",
          params: { organizationSlug: organization.slug },
          replace: true,
        })
      : redirect({ to: "/onboarding", replace: true });
  },
});
