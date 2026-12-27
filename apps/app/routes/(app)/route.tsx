import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { AuthErrorBoundary, RouteError, SessionGate } from "#components/auth";
import { Layout } from "#components/layout";
import { MembershipGate } from "#components/organization";
import { hasOrganization } from "#lib/guards";

// Pages in the app shell, for users with an organization. A page for users without
// one goes in `(setup)`.
export const Route = createFileRoute("/(app)")({
  // Nothing is returned into route context: the gates below make the queries the
  // single source of truth for the mounted tree, and a copy taken here would go
  // stale the moment the session is revalidated.
  beforeLoad: async (args) => {
    if (!(await hasOrganization(args))) throw redirect({ to: "/onboarding" });
  },
  component: AppLayout,
  errorComponent: RouteError,
});

function AppLayout() {
  return (
    <AuthErrorBoundary>
      <Layout>
        <SessionGate>
          <MembershipGate>
            <Outlet />
          </MembershipGate>
        </SessionGate>
      </Layout>
    </AuthErrorBoundary>
  );
}
