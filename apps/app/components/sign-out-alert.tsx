import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { cn } from "@repo/ui";

import { getUiMessage } from "#lib/error-messages";

/** Show it wherever a sign-out can fail: the user is still signed in then. */
export function SignOutAlert({
  error,
  className,
}: {
  error: Error;
  className?: string;
}) {
  const { t } = useLingui();
  const message = t(getUiMessage(error, msg`Please try again.`));

  return (
    <p
      role="alert"
      className={cn("text-sm wrap-anywhere text-destructive", className)}
    >
      {t`Could not sign out. ${message}`}
    </p>
  );
}
