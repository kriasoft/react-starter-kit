import { createFileRoute, Outlet } from "@tanstack/react-router";

import { RouteError, SessionGate } from "#components/auth";
import { SignedInUser } from "#components/signed-in-user";
import { requireSession } from "#lib/guards";

// Pages for signed-in users who may not have an organization yet.
export const Route = createFileRoute("/(setup)")({
  beforeLoad: async (args) => {
    await requireSession(args);
  },
  component: SetupLayout,
  // Also for the pages, whose own guards and queries can fail. An error boundary
  // inside the layout would catch those without running the guards again.
  errorComponent: RouteError,
});

function SetupLayout() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center bg-muted/40 p-6">
      <main className="w-full max-w-md">
        <SessionGate>
          <Outlet />
        </SessionGate>
      </main>
      <footer className="mt-6 w-full max-w-md">
        <SignedInUser />
      </footer>
    </div>
  );
}
