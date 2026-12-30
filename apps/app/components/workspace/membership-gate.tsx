import { Trans } from "@lingui/react/macro";
import { useRouter } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";

import { canEnterApp } from "#lib/guards";
import { useOrganizationsQuery } from "#lib/queries/organization";
import { useSessionQuery } from "#lib/queries/session";

/**
 * Applies the guard of `(app)` to the mounted pages too: a refetch can find that the
 * user belongs to no organization any more. The guard then leads to onboarding.
 */
export function MembershipGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { data: session } = useSessionQuery();
  const userId = session?.user.id;
  const { data: organizations } = useOrganizationsQuery(userId);
  const canEnter = canEnterApp(organizations);

  useEffect(() => {
    if (!canEnter) void router.invalidate();
  }, [canEnter, userId, router]);

  return canEnter ? (
    children
  ) : (
    <p className="p-6 text-sm text-muted-foreground">
      <Trans>Loading...</Trans>
    </p>
  );
}
