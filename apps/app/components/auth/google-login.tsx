import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import { auth } from "#lib/auth";
import { getUiMessage } from "#lib/error-messages";
import { sessionQueryKey } from "#lib/queries/session";

interface GoogleLoginProps {
  onError: (error: MessageDescriptor | null) => void;
  isDisabled?: boolean;
  onLoadingChange?: (loading: boolean) => void;
  /** Post-auth redirect destination (already validated by caller). */
  returnTo?: string;
}

export function GoogleLogin({
  onError,
  isDisabled,
  onLoadingChange,
  returnTo,
}: GoogleLoginProps) {
  const queryClient = useQueryClient();
  const [isLoading, setIsLoading] = useState(false);

  const setLoading = useCallback(
    (loading: boolean) => {
      setIsLoading(loading);
      onLoadingChange?.(loading);
    },
    [onLoadingChange],
  );

  // Back from Google can restore the page as it was left, with the form busy. Leave it
  // busy for a request that is still running, which settles on its own.
  const isRedirectingRef = useRef(false);
  const handlePageShow = useEffectEvent(
    ({ persisted }: PageTransitionEvent) => {
      if (!persisted || !isRedirectingRef.current) return;
      isRedirectingRef.current = false;
      setLoading(false);
    },
  );
  useEffect(() => {
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  const handleGoogleLogin = async () => {
    setLoading(true);
    onError(null);

    try {
      // Clear stale session before OAuth redirect
      queryClient.removeQueries({ queryKey: sessionQueryKey });

      // OAuth redirects to /login which validates session and redirects to returnTo
      const callbackURL = returnTo
        ? `/login?returnTo=${encodeURIComponent(returnTo)}`
        : "/login";

      const result = await auth.signIn.social({
        provider: "google",
        callbackURL,
      });

      if (result?.error) {
        onError(getUiMessage(result.error, msg`Failed to sign in with Google`));
        setLoading(false);
      } else if (result?.data?.redirect) {
        isRedirectingRef.current = true; // Stay busy until the browser leaves
      } else {
        setLoading(false);
      }
    } catch (err) {
      console.error("Google login error:", err);
      onError(getUiMessage(err, msg`Failed to sign in with Google`));
      setLoading(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      className="w-full max-sm:h-11"
      onClick={handleGoogleLogin}
      disabled={isDisabled || isLoading}
    >
      <svg
        aria-hidden="true"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        className="mr-2 h-4 w-4"
      >
        <path
          d="M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z"
          fill="currentColor"
        />
      </svg>
      <Trans>Continue with Google</Trans>
    </Button>
  );
}
