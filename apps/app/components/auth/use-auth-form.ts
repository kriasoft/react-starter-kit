import type { SubmitEvent } from "react";
import { useCallback, useRef, useState } from "react";

import { auth } from "#lib/auth";

import {
  clearCodeRequest,
  type CodeRequest,
  endCodeRequest,
  getNextCodeRequest,
  loadCodeRequest,
  saveCodeRequest,
} from "./code-request";

type AuthStep = "method" | "email" | "otp";

// Minimal state machine for passwordless OTP flow. Intentionally shallow:
// - Errors are orthogonal to steps (can occur at any step), except those about the
//   code, which OtpVerification shows under its field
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
  // A phone can discard the tab while its user reads the code in the mail app, so a
  // reload has to come back to the code step.
  const page = `${mode} ${returnTo ?? ""}`;
  const [codeRequest, setCodeRequest] = useState(() => loadCodeRequest(page));
  const [step, setStep] = useState<AuthStep>(codeRequest ? "otp" : "method");
  const [email, setEmail] = useState(codeRequest?.email ?? "");
  const [isLoading, setIsLoading] = useState(false);
  // Counter-based to handle overlapping child operations (e.g., rapid double-click)
  const [pendingOps, setPendingOps] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // Post-auth work runs once per form. Disabling is state-backed and therefore
  // not synchronous, so two completions can still land before React rerenders.
  const hasSucceededRef = useRef(false);
  // Track child loading via counter to correctly handle overlapping operations.
  // A new attempt clears the form's error.
  const setChildBusy = useCallback((busy: boolean) => {
    if (busy) setError(null);
    setPendingOps((c) => (busy ? c + 1 : Math.max(0, c - 1)));
  }, []);

  // Unified busy state: disables navigation and other auth methods while any flow is active
  const isDisabled = isLoading || pendingOps > 0;

  const onAuthSuccess = async () => {
    if (hasSucceededRef.current) return;
    hasSucceededRef.current = true;
    // Used, so nothing may return to it, even if the rest fails
    clearCodeRequest();
    setCodeRequest((request) => request && endCodeRequest(request));

    try {
      setIsLoading(true);
      setError(null);
      await onSuccess();
    } catch (err) {
      console.error("Post-auth error:", err);
      setError("Something went wrong. Please try again.");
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
    clearCodeRequest();
    transitionTo("email");
  };

  const updateCodeRequest = (request: CodeRequest) => {
    setCodeRequest(request);
    saveCodeRequest(page, request);
  };

  const sendOtp = async (e?: SubmitEvent) => {
    e?.preventDefault();

    // Normalize before auth calls to prevent case/whitespace mismatches
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return;
    setEmail(normalizedEmail);

    // Back and forth with the same address. The code step can resend. Another email
    // here would use up the limit, and once past it nobody could get back to a code
    // that still works.
    if (
      codeRequest?.email === normalizedEmail &&
      Date.now() < codeRequest.expiresAt
    ) {
      saveCodeRequest(page, codeRequest);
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
        updateCodeRequest(getNextCodeRequest(normalizedEmail));
        transitionTo("otp");
      } else if (result.error) {
        setError(
          result.error.message || "Couldn’t send the code. Please try again.",
        );
      }
    } catch (err) {
      console.error("Email OTP error:", err);
      setError("Couldn’t send the code. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const changeEmail = (value: string) => {
    setEmail(value);
  };

  return {
    // State
    step,
    email,
    codeRequest,
    isDisabled,
    error,
    mode,

    // Actions
    changeEmail,
    onAuthSuccess,
    setError,
    sendOtp,
    goToEmailStep,
    goToMethodStep,
    backToEmailStep,
    updateCodeRequest,
    setChildBusy,
  };
}
