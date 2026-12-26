import {
  EMAIL_OTP_ALLOWED_ATTEMPTS,
  EMAIL_OTP_EXPIRES_IN_SECONDS,
} from "@repo/core";
import { Button, cn, Input } from "@repo/ui";
import type { SubmitEvent } from "react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { auth } from "#lib/auth";

import {
  type CodeRequest,
  getNextCodeRequest,
  RESEND_COOLDOWN_SECONDS,
} from "./code-request";

interface Problem {
  message: string;
  /** The API refused what is in the field. */
  isEntryRefused?: boolean;
}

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

function subscribeToSeconds(onChange: () => void) {
  const timer = setInterval(onChange, 1000);
  return () => clearInterval(timer);
}

/**
 * Counts down to a deadline, not by ticks: the wait after a 429 can be long, and
 * browsers throttle timers in background tabs.
 */
function useSecondsUntil(deadline: number) {
  return useSyncExternalStore(subscribeToSeconds, () =>
    Math.max(0, Math.ceil((deadline - Date.now()) / 1000)),
  );
}

interface OtpVerificationProps {
  request: CodeRequest;
  /** Called after another request or a wrong guess. */
  onRequestChange: (request: CodeRequest) => void;
  onSuccess: () => void;
  onLoadingChange?: (loading: boolean) => void;
  isDisabled?: boolean;
}

export function OtpVerification({
  request,
  onRequestChange,
  onSuccess,
  onLoadingChange,
  isDisabled,
}: OtpVerificationProps) {
  const { email } = request;
  const [otp, setOtp] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  // For good: only a new code helps
  const [isCodeRefused, setIsCodeRefused] = useState(false);
  const cooldownSecondsLeft = useSecondsUntil(request.resendAt);
  const isCoolingDown = cooldownSecondsLeft > 0;
  const disabled = isDisabled || isLoading;
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const newCodeRef = useRef<HTMLButtonElement>(null);
  const problemRef = useRef<HTMLParagraphElement>(null);
  const shouldRestoreFocusRef = useRef(false);

  const setLoading = useCallback(
    (loading: boolean) => {
      setIsLoading(loading);
      onLoadingChange?.(loading);
    },
    [onLoadingChange],
  );

  // Disabling the focused control drops focus to the body, and only an enabled
  // input can take it back. Focus the user moved elsewhere stays there. Selected, so
  // that typing replaces a refused code, which already fills the field. Without a
  // usable code, the next step is the button, or the explanation while it counts down.
  useEffect(() => {
    if (disabled || !shouldRestoreFocusRef.current) return;
    shouldRestoreFocusRef.current = false;
    if (document.activeElement !== document.body) return;
    if (isCodeRefused) {
      newCodeRef.current?.focus();
      if (newCodeRef.current?.disabled) problemRef.current?.focus();
    } else {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [disabled, isCodeRefused]);

  // There is no email on its way to wait for, and nothing for a reload to return to.
  const refuseCode = (message: string) => {
    const now = Date.now();
    // Longer than the form's own wait, so the API asked for it
    const isServerWait =
      request.resendAt - now > RESEND_COOLDOWN_SECONDS * 1000;
    onRequestChange({
      ...request,
      resendAt: isServerWait ? request.resendAt : now,
      expiresAt: now,
    });
    setOtp("");
    setIsCodeRefused(true);
    setProblem({ message });
  };

  const handleOtpVerification = async (e: SubmitEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (!otp) return;

    try {
      setLoading(true);
      setProblem(null);

      const result = await auth.signIn.emailOtp({
        email,
        otp,
      });

      if (result.data) {
        onSuccess();
        return;
      }

      const code = "code" in result.error ? result.error.code : undefined;
      const wrongGuesses =
        request.wrongGuesses + (code === "INVALID_OTP" ? 1 : 0);

      if (
        code === "TOO_MANY_ATTEMPTS" ||
        // The API says so only on the next try, which its rate limit may refuse
        wrongGuesses >= EMAIL_OTP_ALLOWED_ATTEMPTS
      ) {
        refuseCode("Too many wrong codes. Get a new code to continue.");
      } else if (code === "OTP_EXPIRED") {
        refuseCode("This code has expired. Get a new code to continue.");
      } else if (code === "INVALID_OTP") {
        onRequestChange({ ...request, wrongGuesses });
        // Not only a typo: also the answer when no code is left to compare with
        setProblem({
          message:
            "That code didn’t work. Check the latest email or resend the code.",
          isEntryRefused: true,
        });
      } else if (result.error.status === 429) {
        setProblem({
          message: "Too many attempts. Wait a minute, then try again.",
        });
      } else {
        setProblem({ message: "Couldn’t check the code. Please try again." });
      }
      shouldRestoreFocusRef.current = true;
    } catch (err) {
      console.error("OTP verification error:", err);
      setProblem({ message: "Couldn’t check the code. Please try again." });
      shouldRestoreFocusRef.current = true;
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (isCoolingDown) return;

    try {
      setLoading(true);
      setProblem(null);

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
        onRequestChange({
          ...request,
          resendAt: Date.now() + retryAfterSeconds * 1000,
        });
        // The server's message may name a wait, which would go stale beside
        // the countdown
        setProblem({
          message: "Too many requests. No new code was sent.",
        });
      } else if (result.error) {
        setProblem({
          message: "Couldn’t send the code. Please try again.",
        });
      } else {
        // Not on failure: a 429 does not invalidate the previous code
        setOtp("");
        setIsCodeRefused(false);
        onRequestChange(getNextCodeRequest(email, request));
      }
    } catch (err) {
      console.error("Email OTP error:", err);
      // Only the answer can be lost, as when a phone leaves for the mail app, so a
      // new code may arrive and must not be shut out
      setIsCodeRefused(false);
      setProblem({
        message: "Couldn’t send the code. Please try again.",
      });
    } finally {
      shouldRestoreFocusRef.current = true;
      setLoading(false);
    }
  };

  const resendLabel = isCodeRefused ? "Get a new code" : "Resend code";

  return (
    <form onSubmit={handleOtpVerification} className="flex flex-col gap-3">
      {/* Without a usable code there is nothing to enter, only a new one to get */}
      {!isCodeRefused && (
        <>
          <label htmlFor={id} className="sr-only">
            Verification code
          </label>
          <Input
            id={id}
            ref={inputRef}
            type="text"
            placeholder="Enter 6-digit code"
            value={otp}
            onChange={(e) => {
              setOtp(e.target.value.replace(/\D/g, "").slice(0, 6));
              setProblem(null);
            }}
            disabled={disabled}
            autoComplete="one-time-code"
            aria-invalid={problem?.isEntryRefused ?? false}
            aria-describedby={
              problem ? `${id}-problem ${id}-hint` : `${id}-hint`
            }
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
        </>
      )}
      {problem && (
        <p
          ref={problemRef}
          id={`${id}-problem`}
          role="alert"
          tabIndex={-1}
          className="text-center text-sm text-balance text-destructive outline-none"
        >
          {problem.message}
        </p>
      )}
      {!isCodeRefused && (
        <>
          <Button
            type="submit"
            variant="default"
            className="w-full max-sm:h-11"
            disabled={disabled || otp.length !== 6}
          >
            Verify code
          </Button>
          {/* What to do without an email, not that one was sent: the API reports success
          even when delivery fails. */}
          <p
            id={`${id}-hint`}
            className="text-center text-sm text-balance text-muted-foreground"
          >
            The code lasts {EMAIL_OTP_EXPIRES_IN_SECONDS / 60} minutes.{" "}
            <span className="block">No email? Check your spam folder.</span>
          </p>
        </>
      )}
      <Button
        ref={newCodeRef}
        type="button"
        variant={isCodeRefused && !isCoolingDown ? "default" : "ghost"}
        className={cn(
          "w-full text-sm max-sm:h-11 tabular-nums",
          // Disabled, but people read the countdown
          isCoolingDown && "text-muted-foreground disabled:opacity-100",
        )}
        onClick={handleResendOtp}
        disabled={disabled || isCoolingDown}
      >
        {isCoolingDown
          ? `${resendLabel} in ${formatCountdown(cooldownSecondsLeft)}`
          : resendLabel}
      </Button>
    </form>
  );
}
