import { Avatar, AvatarFallback, Button } from "@repo/ui";
import { LogOut, RefreshCw, User } from "lucide-react";

import { useSessionQuery, useSignOut } from "#lib/queries/session";

export function UserMenu() {
  const { data: session, isPending, error, refetch } = useSessionQuery();
  const signOut = useSignOut();

  if (isPending) {
    return (
      <div className="flex items-center gap-2 px-3 py-2">
        <div className="h-8 w-8 rounded-full bg-muted animate-pulse" />
        <div className="flex-1">
          <div className="h-4 w-20 bg-muted rounded animate-pulse" />
        </div>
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
          <RefreshCw className="h-3 w-3" />
          Retry
        </Button>
      </div>
    );
  }

  const user = session?.user;

  if (!user) {
    return null;
  }

  const name = user.name?.trim();

  return (
    <div>
      <div className="flex items-center gap-3 px-3 py-2">
        <Avatar aria-hidden className="h-8 w-8">
          <AvatarFallback>
            {name ? (
              Array.from(name)[0]?.toUpperCase()
            ) : (
              <User className="h-4 w-4" />
            )}
          </AvatarFallback>
        </Avatar>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium truncate">{name || user.email}</p>
          {name && (
            <p className="text-xs text-muted-foreground truncate">
              {user.email}
            </p>
          )}
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="max-sm:size-11"
          onClick={() => signOut.mutate()}
          disabled={signOut.isPending}
          title="Sign out"
          aria-label="Sign out"
        >
          <LogOut className="h-4 w-4" />
        </Button>
      </div>

      {/* A failed sign-out leaves the user signed in, so saying nothing would
          be the same lie as signing them out locally. */}
      {signOut.error && (
        <p role="alert" className="px-3 text-sm text-destructive">
          Could not sign out: {signOut.error.message}
        </p>
      )}
    </div>
  );
}
