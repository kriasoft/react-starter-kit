import { createFileRoute, Outlet } from "@tanstack/react-router";

import { OrganizationGate } from "#components/organization";
import { loadOrganizations } from "#lib/guards";

/**
 * Pages of the organization that the URL names. The guard only makes sure that the
 * list is fresh before `OrganizationGate` says that there is no such page. Pages get
 * the organization from `useTenantScope()`.
 */
export const Route = createFileRoute("/(app)/$organizationSlug")({
  beforeLoad: async (args) => {
    await loadOrganizations(args, (organizations) =>
      organizations.some(({ slug }) => slug === args.params.organizationSlug),
    );
  },
  component: OrganizationLayout,
});

function OrganizationLayout() {
  return (
    <OrganizationGate>
      <Outlet />
    </OrganizationGate>
  );
}
