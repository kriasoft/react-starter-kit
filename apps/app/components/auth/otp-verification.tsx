import { msg, plural } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import {
  EMAIL_OTP_ALLOWED_ATTEMPTS,
  EMAIL_OTP_EXPIRES_IN_SECONDS,
} from "@repo/shared";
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
import { getUiMessage } from "#lib/error-messages";
import { translate, type UiMessage } from "#lib/i18n";

import {
  type OtpRequest,
  getEndedOtpRequest,
  getNextOtpRequest,
  RESEND_COOLDOWN_SECONDS,
} from "./otp-request";

interface OtpError {
  message: UiMessage;
  /** The API refused what is in the field. */
  isInputInvalid?: boolean;
}

/**
 * 0 if the header is missing or malformed. Call it in `onError`, because
 * `result.error` has no headers.
 */
function getRetryAfterSeconds(headers: Headers): number {
  const seconds = Number(headers.get("Retry-After"));
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 0;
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
  request: OtpRequest;
  /** Called when a resend or a refused code changes the request. */
  onRequestChange: (request: OtpRequest) => void;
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
  const { t, i18n } = useLingui();
  const { email } = request;
  const [otp, setOtp] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<OtpError | null>(null);
  // The current code has expired or has no guesses left
  const [needsNewOtp, setNeedsNewOtp] = useState(false);
  const cooldownSecondsLeft = useSecondsUntil(request.resendAt);
  const isCoolingDown = cooldownSecondsLeft > 0;
  const disabled = isDisabled || isLoading;
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const resendButtonRef = useRef<HTMLButtonElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);

  const setLoading = useCallback(
    (loading: boolean) => {
      setIsLoading(loading);
      onLoadingChange?.(loading);
    },
    [onLoadingChange],
  );

  // Disabling the focused control drops focus to the body. Give it back once the form
  // is enabled, unless the user moved it elsewhere. While the resend button counts
  // down it cannot take focus, so the error does.
  useEffect(() => {
    if (disabled || document.activeElement !== document.body) return;
    if (needsNewOtp) {
      resendButtonRef.current?.focus();
      if (resendButtonRef.current?.disabled) errorRef.current?.focus();
    } else {
      inputRef.current?.focus();
      inputRef.current?.select(); // Typing replaces a refused code
    }
  }, [disabled, needsNewOtp]);

  const requireNewOtp = (message: UiMessage) => {
    onRequestChange(getEndedOtpRequest(request));
    setOtp("");
    setNeedsNewOtp(true);
    setError({ message });
  };

  const handleOtpVerification = async (e: SubmitEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (!otp) return;

    try {
      setLoading(true);
      setError(null);

      let retryAfterSeconds = 0;
      const result = await auth.signIn.emailOtp(
        { email, otp },
        {
          onError({ response }) {
            retryAfterSeconds = getRetryAfterSeconds(response.headers);
          },
        },
      );

      if (result.data) {
        onSuccess();
        return;
      }

      const errorCode = "code" in result.error ? result.error.code : undefined;
      const failedAttempts =
        request.failedAttempts + (errorCode === "INVALID_OTP" ? 1 : 0);

      if (
        errorCode === "TOO_MANY_ATTEMPTS" ||
        // The API says so only on the next attempt, which its rate limit may refuse
        failedAttempts >= EMAIL_OTP_ALLOWED_ATTEMPTS
      ) {
        requireNewOtp(msg`Too many wrong codes. Get a new code to continue.`);
      } else if (errorCode === "OTP_EXPIRED") {
        requireNewOtp(msg`This code has expired. Get a new code to continue.`);
      } else if (errorCode === "INVALID_OTP") {
        onRequestChange({ ...request, failedAttempts });
        // Don't blame a typo: this is also the answer when the API has no code left
        setError({
          message: msg`That code didn’t work. Check the latest email or resend the code.`,
          isInputInvalid: true,
        });
      } else if (result.error.status === 429) {
        const now = Date.now();
        // In whole minutes, like the message below: people wait as long as it says
        const retryAt = now + Math.ceil(retryAfterSeconds / 60) * 60_000;
        if (retryAfterSeconds > 0 && retryAt >= request.expiresAt) {
          // A resend before then renews this code, but maybe not for long enough
          const newOtpAt = Math.max(retryAt, request.resendAt);
          const minutes = Math.ceil((newOtpAt - now) / 60_000);
          setError({
            message: msg`This code will expire before you can try again. Request a new code in ${plural(minutes, { one: "# minute", other: "# minutes" })}.`,
          });
        } else {
          // Names the wait, if the API sent one
          setError({
            message: getUiMessage(
              result.error,
              msg`Too many attempts. Please try again later.`,
            ),
          });
        }
      } else {
        setError({ message: msg`Couldn’t check the code. Please try again.` });
      }
    } catch (err) {
      console.error("OTP verification error:", err);
      setError({ message: msg`Couldn’t check the code. Please try again.` });
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (isCoolingDown) return;

    try {
      setLoading(true);
      setError(null);

      let retryAfterSeconds = 0;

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
          resendAt:
            Date.now() + (retryAfterSeconds || RESEND_COOLDOWN_SECONDS) * 1000,
        });
        // `getUiMessage()` would name the wait, which would go stale beside
        // the countdown
        setError({
          message: msg`Too many requests. No new code was sent.`,
        });
      } else if (result.error) {
        setError({
          message: msg`Couldn’t send the code. Please try again.`,
        });
      } else {
        // Not on failure: a 429 does not invalidate the previous code
        setOtp("");
        setNeedsNewOtp(false);
        onRequestChange(getNextOtpRequest(email, request));
      }
    } catch (err) {
      console.error("Email OTP error:", err);
      setError({
        message: msg`Couldn’t send the code. Please try again.`,
      });
    } finally {
      setLoading(false);
    }
  };

  const lifetimeInMinutes = EMAIL_OTP_EXPIRES_IN_SECONDS / 60;
  const countdown = formatCountdown(cooldownSecondsLeft);
  const newOtpLabel = isCoolingDown
    ? t`Get a new code in ${countdown}`
    : t`Get a new code`;
  const resendLabel = isCoolingDown
    ? t`Resend code in ${countdown}`
    : t`Resend code`;

  return (
    <form onSubmit={handleOtpVerification} className="flex flex-col gap-3">
      {!needsNewOtp && (
        <>
          <label htmlFor={id} className="sr-only">
            <Trans>Verification code</Trans>
          </label>
          <Input
            id={id}
            ref={inputRef}
            type="text"
            placeholder={t`Enter 6-digit code`}
            value={otp}
            onChange={(e) => {
              setOtp(e.target.value.replace(/\D/g, "").slice(0, 6));
              setError(null);
            }}
            disabled={disabled}
            autoComplete="one-time-code"
            aria-invalid={error?.isInputInvalid ?? false}
            aria-describedby={error ? `${id}-error ${id}-hint` : `${id}-hint`}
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
      {error && (
        <p
          ref={errorRef}
          id={`${id}-error`}
          role="alert"
          tabIndex={-1}
          className="text-center text-sm text-balance text-destructive outline-none"
        >
          {translate(i18n, error.message)}
        </p>
      )}
      {!needsNewOtp && (
        <>
          <Button
            type="submit"
            variant="default"
            className="w-full max-sm:h-11"
            disabled={disabled || otp.length !== 6}
          >
            <Trans>Verify code</Trans>
          </Button>
          {/* Don't claim an email was sent; see `OtpStep` */}
          <p
            id={`${id}-hint`}
            className="text-center text-sm text-balance text-muted-foreground"
          >
            <Plural
              value={lifetimeInMinutes}
              one="The code lasts # minute."
              other="The code lasts # minutes."
            />{" "}
            <span className="block">
              <Trans>No email? Check your spam folder.</Trans>
            </span>
          </p>
        </>
      )}
      <Button
        ref={resendButtonRef}
        type="button"
        variant={needsNewOtp && !isCoolingDown ? "default" : "ghost"}
        className={cn(
          "w-full text-sm max-sm:h-11 tabular-nums",
          // Disabled, but people read the countdown
          isCoolingDown && "text-muted-foreground disabled:opacity-100",
        )}
        onClick={handleResendOtp}
        disabled={disabled || isCoolingDown}
      >
        {needsNewOtp ? newOtpLabel : resendLabel}
      </Button>
    </form>
  );
}
