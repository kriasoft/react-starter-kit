import { Trans } from "@lingui/react/macro";
import { useRouter } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";

import { isUnauthenticatedError } from "#lib/errors";
import { isValidSession, useSessionQuery } from "#lib/queries/session";

/**
 * `beforeLoad` guarantees a session at mount, but `revalidateSession()` empties
 * the cache while the app stays mounted, so pages would briefly read a missing
 * session as a signed-out one. Holding the outlet until it resolves is what lets
 * every page below read the session directly.
 *
 * Errors go to the boundary above, which offers sign-in recovery on a 401. The
 * exception is a background refetch, which runs each time the tab becomes visible
 * again: while the cached session is valid, only a 401 may take the page down.
 */
export function SessionGate({ children }: { children: ReactNode }) {
  const { data: session, isPending, error } = useSessionQuery();
  const router = useRouter();
  const valid = isValidSession(session);

  // A focus or reconnect refetch can discover an expired session with no
  // navigation in flight, so nothing would otherwise move the user off this
  // page. Re-running `beforeLoad` performs the redirect, `returnTo` and all.
  useEffect(() => {
    if (!isPending && !valid) void router.invalidate();
  }, [isPending, valid, router]);

  if (error && (!valid || isUnauthenticatedError(error))) throw error;
  if (isPending || !valid) {
    return (
      <p className="p-6 text-sm text-muted-foreground">
        <Trans>Loading...</Trans>
      </p>
    );
  }

  return children;
}
