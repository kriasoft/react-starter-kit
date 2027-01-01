import { useLingui } from "@lingui/react/macro";
import { cn } from "@repo/ui";

import { getUiMessage } from "#lib/error-messages";
import { translate } from "#lib/i18n";

/** Show it wherever a sign-out can fail: the user is still signed in then. */
export function SignOutAlert({
  error,
  className,
}: {
  error: Error;
  className?: string;
}) {
  const { t, i18n } = useLingui();
  const message = translate(i18n, getUiMessage(error));

  return (
    <p
      role="alert"
      className={cn("text-sm wrap-anywhere text-destructive", className)}
    >
      {t`Could not sign out: ${message}`}
    </p>
  );
}
