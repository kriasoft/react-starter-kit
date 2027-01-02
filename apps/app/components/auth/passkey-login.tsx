import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button } from "@repo/ui";
import { KeyRound } from "lucide-react";
import { useCallback, useState } from "react";

import { auth } from "#lib/auth";
import { getUiMessage } from "#lib/error-messages";

interface PasskeyLoginProps {
  onSuccess: () => void;
  onError: (error: MessageDescriptor | null) => void;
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
      // Returns refusals and WebAuthn errors, but rejects if there is no connection
      // before the prompt
      const result = await auth.signIn.passkey();

      if (result.data) {
        onSuccess();
      } else if (result.error) {
        // These two codes mostly mean a dismissed prompt or a timeout, though browsers use
        // the error behind the second for more. Better Auth's client makes up
        // `AUTH_CANCELLED` for other failures, also a connection lost after the prompt.
        const errorCode =
          "code" in result.error ? result.error.code : undefined;
        if (
          errorCode === "ERROR_CEREMONY_ABORTED" ||
          errorCode === "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY"
        ) {
          onError(msg`Passkey authentication was canceled or timed out.`);
        } else {
          // A WebAuthn fault makes no request, so nothing else shows its code
          console.error("Passkey login error:", result.error);
          onError(
            getUiMessage(
              result.error,
              msg`Passkey login could not be completed. Try again.`,
            ),
          );
        }
      }
    } catch (err) {
      console.error("Passkey login error:", err);
      onError(
        getUiMessage(
          err,
          msg`Passkey login could not be completed. Try again.`,
        ),
      );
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
