import { Button } from "@repo/ui";
import { useLocation } from "@tanstack/react-router";

import { useSignOut } from "#lib/queries/session";

/**
 * Signs out and returns to this page after the next sign-in: with another
 * account, or with an email code, which verifies the address.
 */
export function SignInAgainButton({ children }: { children: string }) {
  const { href } = useLocation();
  const signOut = useSignOut();

  return (
    <div className="space-y-2">
      <Button
        size="lg"
        className="max-sm:h-11"
        disabled={signOut.isPending}
        onClick={() => signOut.mutate({ returnTo: href })}
      >
        {children}
      </Button>
      {signOut.error && (
        <p role="alert" className="text-sm text-destructive">
          Could not sign out: {signOut.error.message}
        </p>
      )}
    </div>
  );
}
