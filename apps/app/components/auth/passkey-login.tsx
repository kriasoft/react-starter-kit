import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button } from "@repo/ui";
import { KeyRound } from "lucide-react";
import { useCallback, useState } from "react";

import { auth } from "#lib/auth";
import { getUiMessage } from "#lib/error-messages";
import type { UiMessage } from "#lib/i18n";

interface PasskeyLoginProps {
  onSuccess: () => void;
  onError: (error: UiMessage | null) => void;
  onLoadingChange?: (loading: boolean) => void;
  isDisabled?: boolean;
}

/**
 * Passkey sign-in component using WebAuthn.
 *
 * WebAuthn handles credential discovery - no email input needed.
 * The browser prompts the user to select from their available passkeys.
 *
 * Sign-in is explicit rather than autofill-driven. Conditional mediation needs
 * a mounted input whose `autocomplete` ends in `webauthn`, and this form shows
 * no input until the user has already chosen the email method.
 */
export function PasskeyLogin({
  onSuccess,
  onError,
  onLoadingChange,
  isDisabled,
}: PasskeyLoginProps) {
  const [isLoading, setIsLoading] = useState(false);

  const setLoading = useCallback(
    (loading: boolean) => {
      setIsLoading(loading);
      onLoadingChange?.(loading);
    },
    [onLoadingChange],
  );

  const handlePasskeyLogin = async () => {
    // aria-disabled still takes clicks and keys, so ignore a repeat while pending
    if (isLoading) return;
    // Check WebAuthn support before attempting
    if (!window.PublicKeyCredential) {
      onError(msg`Your browser doesn’t support passkeys.`);
      return;
    }

    setLoading(true);
    onError(null);

    try {
      // Better Auth passkey client returns errors via result.error for HTTP/WebAuthn errors,
      // but network failures (offline, DNS) can still reject
      const result = await auth.signIn.passkey();

      if (result.data) {
        onSuccess();
      } else if (result.error) {
        // Better Auth passes WebAuthn codes through, but its message is always
        // "Auth cancelled". Other ERROR_* codes are authenticator or
        // configuration faults, so they must not read as a cancel.
        const errorCode =
          "code" in result.error ? result.error.code : undefined;
        if (
          errorCode === "ERROR_CEREMONY_ABORTED" ||
          errorCode === "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY"
        ) {
          onError(msg`Passkey authentication was canceled or timed out.`);
        } else if (
          errorCode === "AUTH_CANCELLED" ||
          errorCode?.startsWith("ERROR_")
        ) {
          onError(msg`Passkey login could not be completed. Try again.`);
        } else {
          onError(
            getUiMessage(
              result.error,
              msg`Passkey login could not be completed. Try again.`,
            ),
          );
        }
      }
    } catch {
      // Network-level failures (offline, DNS, connection refused)
      onError(msg`Network error. Please check your connection and try again.`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      onClick={handlePasskeyLogin}
      // Native `disabled` would drop the focus. It applies only when another
      // method is busy, because this button is busy too while its own runs.
      disabled={isDisabled && !isLoading}
      aria-disabled={isLoading}
      className="w-full max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
    >
      <KeyRound className="mr-2 h-4 w-4" />
      <Trans>Log in with passkey</Trans>
    </Button>
  );
}
