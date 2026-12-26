import { getOrganizationSlugError } from "@repo/core";
import { createFileRoute, redirect } from "@tanstack/react-router";

import { canEnterApp, loadOrganizations } from "#lib/guards";
import { findLastOrganization } from "#lib/last-organization";

/**
 * Opens the organization the user opened last.
 *
 * A stored slug can break the rule, for example when its word was reserved later. The
 * dashboard of `login` or `onboarding` would be another page, which leads back here,
 * forever. The settings below such a slug do open, so this leads to the one where the
 * URL can be changed.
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
