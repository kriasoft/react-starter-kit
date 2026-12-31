import { Trans } from "@lingui/react/macro";
import { Button } from "@repo/ui";
import { useLocation } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { SignOutAlert } from "#components/sign-out-alert";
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
    <div className="flex flex-wrap gap-2 max-sm:flex-col">
      <Button
        size="lg"
        className="max-sm:h-11 aria-disabled:opacity-50"
        aria-disabled={signOut.isPending} // Keeps the focus, unlike `disabled`
        onClick={() => {
          if (!signOut.isPending) signOut.mutate({ returnTo: href });
        }}
      >
        {signOut.isPending ? <Trans>Signing out...</Trans> : label}
      </Button>
      {children}
      {signOut.error && (
        <SignOutAlert error={signOut.error} className="basis-full" />
      )}
    </div>
  );
}
