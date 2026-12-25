import { Button, Skeleton } from "@repo/ui";
import { LogOut, RefreshCw } from "lucide-react";

import { SignOutAlert } from "#components/sign-out-alert";
import { UserIdentity } from "#components/user-identity";
import { useSessionQuery, useSignOut } from "#lib/queries/session";

/**
 * For the pages outside the app shell, which has `AccountMenu`. Signing out is one
 * click here: someone in the wrong account has nothing else to do on them.
 */
export function SignedInUser() {
  const { data: session, isPending, error, refetch } = useSessionQuery();
  const signOut = useSignOut();

  if (isPending) {
    return (
      <div className="flex items-center gap-2 px-3 py-2">
        <Skeleton className="size-8 rounded-full" />
        <Skeleton className="h-4 w-24" />
      </div>
    );
  }

  // A failed background refetch leaves the cached session in place.
  if (error && !session) {
    return (
      <div className="px-3 py-2 text-sm text-destructive">
        Failed to load session
        <Button
          variant="ghost"
          size="sm"
          onClick={() => refetch()}
          className="ml-2"
        >
          <RefreshCw />
          Retry
        </Button>
      </div>
    );
  }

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
          onClick={() => signOut.mutate()}
          disabled={signOut.isPending}
          title="Sign out"
          aria-label="Sign out"
        >
          <LogOut />
        </Button>
      </div>

      {signOut.error && <SignOutAlert error={signOut.error} className="px-3" />}
    </div>
  );
}
