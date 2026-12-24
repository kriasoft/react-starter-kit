import { Button } from "@repo/ui";
import { useLocation } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { useSignOut } from "#lib/queries/session";

/**
 * Signs out and returns to this page after the next sign-in: with another
 * account, or with an email code, which verifies the address. `children` are
 * further actions in the same row.
 */
export function SignInAgain({
  label,
  children,
}: {
  label: string;
  children?: ReactNode;
}) {
  const { href } = useLocation();
  const signOut = useSignOut();

  return (
    <div className="flex flex-wrap gap-2">
      <Button
        size="lg"
        className="max-sm:h-11"
        disabled={signOut.isPending}
        onClick={() => signOut.mutate({ returnTo: href })}
      >
        {label}
      </Button>
      {children}
      {signOut.error && (
        <p role="alert" className="basis-full text-sm text-destructive">
          Could not sign out: {signOut.error.message}
        </p>
      )}
    </div>
  );
}
