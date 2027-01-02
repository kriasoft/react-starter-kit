import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import type { SubmitEvent } from "react";
import { useCallback, useRef, useState } from "react";

import { auth } from "#lib/auth";
import { getUiMessage } from "#lib/error-messages";

import {
  clearOtpRequest,
  type OtpRequest,
  getNextOtpRequest,
  loadOtpRequest,
  saveOtpRequest,
} from "./otp-request";

type AuthStep = "method" | "email" | "otp";

// Minimal state machine for passwordless OTP flow. Intentionally shallow:
// - Errors are orthogonal to steps (can occur at any step), except those of the code
//   step, which OtpVerification shows itself
// - No terminal state (component unmounts on success)
// Revisit if adding password fallback or MFA steps.
const VALID_TRANSITIONS: Record<AuthStep, AuthStep[]> = {
  method: ["email"],
  email: ["method", "otp"],
  otp: ["email"],
};

interface UseAuthFormOptions {
  /**
   * Called after successful authentication. Caller is responsible for
   * cache invalidation and navigation. Awaited before form state resets.
   */
  onSuccess: () => Promise<void>;
  /** Copy and passkey availability. Both modes run the same OTP flow. */
  mode?: "login" | "signup";
  returnTo?: string;
}

export function useAuthForm({
  onSuccess,
  mode = "login",
  returnTo,
}: UseAuthFormOptions) {
  // Start at the code step after a reload: a phone can discard the tab while its user
  // is in the mail app.
  const pageKey = `${mode} ${returnTo ?? ""}`;
  const [otpRequest, setOtpRequest] = useState(() => loadOtpRequest(pageKey));
  const [step, setStep] = useState<AuthStep>(otpRequest ? "otp" : "method");
  const [email, setEmail] = useState(otpRequest?.email ?? "");
  const [isLoading, setIsLoading] = useState(false);
  // Counter-based to handle overlapping child operations (e.g., rapid double-click)
  const [pendingOps, setPendingOps] = useState(0);
  const [error, setError] = useState<MessageDescriptor | null>(null);

  // Post-auth work runs once per form. Disabling is state-backed and therefore
  // not synchronous, so two completions can still land before React rerenders.
  const hasSucceededRef = useRef(false);
  // Track child loading via counter to correctly handle overlapping operations.
  const setChildBusy = useCallback((busy: boolean) => {
    if (busy) setError(null); // A new attempt
    setPendingOps((c) => (busy ? c + 1 : Math.max(0, c - 1)));
  }, []);

  // Unified busy state: disables navigation and other auth methods while any flow is active
  const isDisabled = isLoading || pendingOps > 0;

  const onAuthSuccess = async () => {
    if (hasSucceededRef.current) return;
    hasSucceededRef.current = true;
    // Used, so nothing may return to it, even if the rest fails. The countdown stays,
    // because the step is still visible until the page changes.
    clearOtpRequest();
    setOtpRequest((request) => request && { ...request, expiresAt: 0 });

    try {
      setIsLoading(true);
      setError(null);
      await onSuccess();
    } catch (err) {
      console.error("Post-auth error:", err);
      // The session exists, but a used code cannot be entered again
      setError(
        msg`You’re signed in, but the app didn’t load. Reload the page.`,
      );
      hasSucceededRef.current = false; // Allow retry on error
    } finally {
      setIsLoading(false);
    }
  };

  // Validates transitions to prevent invalid step jumps.
  // Returning to "method" resets the success guard to allow fresh auth attempts.
  const transitionTo = (next: AuthStep) => {
    if (!VALID_TRANSITIONS[step].includes(next)) {
      return;
    }
    if (next === "method") {
      hasSucceededRef.current = false;
    }
    setStep(next);
    setError(null);
  };

  const goToEmailStep = () => transitionTo("email");
  const goToMethodStep = () => transitionTo("method");
  const backToEmailStep = () => {
    clearOtpRequest();
    transitionTo("email");
  };

  const updateOtpRequest = (request: OtpRequest) => {
    setOtpRequest(request);
    saveOtpRequest(pageKey, request);
  };

  const sendOtp = async (e?: SubmitEvent) => {
    e?.preventDefault();

    // Normalize before auth calls to prevent case/whitespace mismatches
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return;
    setEmail(normalizedEmail);

    // Back, then the same address again. Sending here could hit the email limit and
    // bar the way to a code that still works. The code step can resend.
    if (
      otpRequest?.email === normalizedEmail &&
      Date.now() < otpRequest.expiresAt
    ) {
      saveOtpRequest(pageKey, otpRequest);
      transitionTo("otp");
      return;
    }

    try {
      setIsLoading(true);
      setError(null);

      // "sign-in" type handles both login and signup (creates user if needed)
      const result = await auth.emailOtp.sendVerificationOtp({
        email: normalizedEmail,
        type: "sign-in",
      });

      if (result.data) {
        updateOtpRequest(getNextOtpRequest(normalizedEmail));
        transitionTo("otp");
      } else if (result.error) {
        setError(
          getUiMessage(
            result.error,
            msg`Couldn’t send the code. Please try again.`,
          ),
        );
      }
    } catch (err) {
      console.error("Email OTP error:", err);
      setError(
        getUiMessage(err, msg`Couldn’t send the code. Please try again.`),
      );
    } finally {
      setIsLoading(false);
    }
  };

  return {
    // State
    step,
    email,
    otpRequest,
    isDisabled,
    error,

    // Actions
    setEmail,
    onAuthSuccess,
    setError,
    sendOtp,
    goToEmailStep,
    goToMethodStep,
    backToEmailStep,
    updateOtpRequest,
    setChildBusy,
  };
}
