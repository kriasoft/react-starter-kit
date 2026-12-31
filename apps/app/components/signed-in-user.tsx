import { useLingui } from "@lingui/react/macro";
import { Button, Skeleton } from "@repo/ui";
import { useLocation } from "@tanstack/react-router";
import { LogOut } from "lucide-react";

import { SignOutAlert } from "#components/sign-out-alert";
import { UserIdentity } from "#components/user-identity";
import { useSessionQuery, useSignOut } from "#lib/queries/session";

/**
 * For the pages outside the app shell, which has `AccountMenu`. Signing out is one
 * click here: someone in the wrong account has nothing else to do on them. The next
 * sign-in leads back to the page, whose link they may not find again.
 */
export function SignedInUser() {
  const { t } = useLingui();
  const { data: session, isPending } = useSessionQuery();
  const { href } = useLocation();
  const signOut = useSignOut();

  if (isPending) {
    return (
      <div className="flex items-center gap-2 px-3 py-2">
        <Skeleton className="size-8 rounded-full" />
        <Skeleton className="h-4 w-24" />
      </div>
    );
  }

  // A failure replaces the whole layout, see `SessionGate`
  const user = session?.user;
  if (!user) {
    return null;
  }

  return (
    <div>
      <div className="flex items-center gap-3 px-3 py-2">
        <UserIdentity user={user} />
        <Button
          variant="ghost"
          size="icon"
          className="max-sm:size-11"
          onClick={() => signOut.mutate({ returnTo: href })}
          disabled={signOut.isPending}
          title={t`Sign out`}
          aria-label={t`Sign out`}
        >
          <LogOut />
        </Button>
      </div>

      {signOut.error && <SignOutAlert error={signOut.error} className="px-3" />}
    </div>
  );
}
