import { Button, Input } from "@repo/ui";
import type { SubmitEvent } from "react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { auth } from "#lib/auth";

const RESEND_COOLDOWN_SECONDS = 30;

// Better Auth email-otp plugin error codes (matches server-side ERROR_CODES)
const OTP_ERROR_CODES = {
  TOO_MANY_ATTEMPTS: "TOO_MANY_ATTEMPTS",
  OTP_EXPIRED: "OTP_EXPIRED",
  INVALID_OTP: "INVALID_OTP",
} as const;

// The per-address limit sends Retry-After, Better Auth sends X-Retry-After.
function getRetryAfterSeconds(headers: Headers): number {
  const value = headers.get("Retry-After") ?? headers.get("X-Retry-After");
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0
    ? Math.ceil(seconds)
    : RESEND_COOLDOWN_SECONDS;
}

function formatCountdown(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

interface OtpVerificationProps {
  email: string;
  onSuccess: () => void;
  onError: (error: string | null) => void;
  onLoadingChange?: (loading: boolean) => void;
  onCancel: () => void;
  isDisabled?: boolean;
}

export function OtpVerification({
  email,
  onSuccess,
  onError,
  onLoadingChange,
  onCancel,
  isDisabled,
}: OtpVerificationProps) {
  const [otp, setOtp] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [cooldownEndsAt, setCooldownEndsAt] = useState(0);
  const [cooldownSecondsLeft, setCooldownSecondsLeft] = useState(0);
  const isCoolingDown = cooldownSecondsLeft > 0;
  const disabled = isDisabled || isLoading;
  const otpId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const shouldFocusInputRef = useRef(false);

  const setLoading = useCallback(
    (loading: boolean) => {
      setIsLoading(loading);
      onLoadingChange?.(loading);
    },
    [onLoadingChange],
  );

  const startResendCooldown = (seconds: number) => {
    setCooldownEndsAt(Date.now() + seconds * 1000);
    setCooldownSecondsLeft(seconds);
  };

  // Counts down to a deadline, not by ticks: the wait after a 429 can be long,
  // and browsers throttle timers in background tabs.
  useEffect(() => {
    if (!isCoolingDown) return;
    const timer = setInterval(
      () =>
        setCooldownSecondsLeft(Math.ceil((cooldownEndsAt - Date.now()) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, [isCoolingDown, cooldownEndsAt]);

  // Disabling the focused control drops focus to the body, and only an enabled
  // input can take it back. Focus the user moved elsewhere stays there.
  useEffect(() => {
    if (disabled || !shouldFocusInputRef.current) return;
    shouldFocusInputRef.current = false;
    if (document.activeElement === document.body) inputRef.current?.focus();
  }, [disabled]);

  const handleOtpVerification = async (e: SubmitEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (!email || !otp) return;

    try {
      setLoading(true);
      onError(null);

      const result = await auth.signIn.emailOtp({
        email,
        otp,
      });

      if (result.data) {
        onSuccess();
      } else if (result.error) {
        const code = "code" in result.error ? result.error.code : undefined;
        if (code === OTP_ERROR_CODES.TOO_MANY_ATTEMPTS) {
          onError("Too many failed attempts. Please request a new code.");
          onCancel();
        } else if (code === OTP_ERROR_CODES.OTP_EXPIRED) {
          onError("Code has expired. Please request a new one.");
          onCancel();
        } else {
          onError(result.error.message || "Invalid verification code");
          shouldFocusInputRef.current = true;
        }
      }
    } catch (err) {
      console.error("OTP verification error:", err);
      onError("Failed to verify code");
      shouldFocusInputRef.current = true;
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (isCoolingDown) return;

    onError(null);

    try {
      setLoading(true);

      // Read in a hook, because `result.error` has no headers
      let retryAfterSeconds = RESEND_COOLDOWN_SECONDS;

      // "sign-in" type handles both login and signup (creates user if needed)
      const result = await auth.emailOtp.sendVerificationOtp(
        { email, type: "sign-in" },
        {
          onError({ response }) {
            retryAfterSeconds = getRetryAfterSeconds(response.headers);
          },
        },
      );

      if (result.error?.status === 429) {
        startResendCooldown(retryAfterSeconds);
        // The server's message may name a wait, which would go stale beside
        // the countdown
        onError("Too many requests. No new code was sent.");
      } else if (result.error) {
        onError(result.error.message || "Failed to send OTP");
      } else {
        // Not on failure: a 429 does not invalidate the previous code
        setOtp("");
        startResendCooldown(RESEND_COOLDOWN_SECONDS);
      }
    } catch (err) {
      console.error("Email OTP error:", err);
      onError("Failed to send verification code");
    } finally {
      shouldFocusInputRef.current = true;
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleOtpVerification} className="flex flex-col gap-3">
      <label htmlFor={otpId} className="sr-only">
        Verification code
      </label>
      <Input
        id={otpId}
        ref={inputRef}
        type="text"
        placeholder="Enter 6-digit code"
        value={otp}
        onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
        disabled={disabled}
        autoComplete="one-time-code"
        required
        // The step exists only to collect this code, so focusing it is what
        // a screen reader user expects on arrival, not a context change.
        // oxlint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        // No `maxLength`: it would cut a pasted "123 456" before `onChange`
        // strips the separator.
        pattern="[0-9]{6}"
        inputMode="numeric"
        className="max-sm:h-11 text-center text-lg md:text-lg tracking-widest placeholder:text-sm placeholder:tracking-normal"
      />
      <Button
        type="submit"
        variant="default"
        className="w-full max-sm:h-11"
        disabled={disabled || otp.length !== 6}
      >
        Verify code
      </Button>
      <Button
        type="button"
        variant="ghost"
        className="w-full text-sm max-sm:h-11"
        onClick={handleResendOtp}
        disabled={disabled || isCoolingDown}
      >
        {isCoolingDown
          ? `Resend code in ${formatCountdown(cooldownSecondsLeft)}`
          : "Resend code"}
      </Button>
    </form>
  );
}
