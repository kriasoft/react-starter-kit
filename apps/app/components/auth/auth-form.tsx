import type { MessageDescriptor } from "@lingui/core";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input, cn } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Mail } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  type ComponentProps,
  type RefObject,
  type SubmitEvent,
} from "react";
import { flushSync } from "react-dom";

import { useSocialProviders } from "#lib/queries/config";

import { GoogleLogin } from "./google-login";
import { OtpVerification } from "./otp-verification";
import { PasskeyLogin } from "./passkey-login";
import { useAuthForm } from "./use-auth-form";

const APP_NAME = import.meta.env.VITE_APP_NAME;

const focusRing =
  "rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

interface AuthFormProps extends ComponentProps<"div"> {
  /**
   * Copy and passkey availability – passkeys need an existing account. Both
   * modes run the same OTP flow, which creates the account when the address
   * is new.
   */
  mode?: "login" | "signup";
  /** Called after successful auth. Awaited before UI progresses. Caller handles cache invalidation and navigation. */
  onSuccess: () => Promise<void>;
  /** Post-auth redirect destination. Must be a safe relative path (validated by caller). */
  returnTo?: string;
  /** What has just happened, shown above the methods. */
  notice?: string;
}

export function AuthForm({
  className,
  onSuccess,
  mode = "login",
  returnTo,
  notice,
  ...props
}: AuthFormProps) {
  const {
    step,
    email,
    otpRequest,
    isDisabled,
    error,
    setEmail,
    onAuthSuccess,
    setError,
    sendOtp,
    goToEmailStep,
    goToMethodStep,
    backToEmailStep,
    updateOtpRequest,
    setChildBusy,
  } = useAuthForm({ onSuccess, mode, returnTo });

  const { t } = useLingui();
  const emailMethodRef = useRef<HTMLButtonElement>(null);
  const backToMethodStep = () => {
    // The back button is about to go. Without this, the focus drops to the body.
    flushSync(goToMethodStep);
    emailMethodRef.current?.focus();
  };

  // Clear error when user changes email
  const handleEmailChange = (value: string) => {
    if (error) setError(null);
    setEmail(value);
  };

  const isSignup = mode === "signup";
  // From the path alone, so it does not reveal whether the invitation exists
  const hint = returnTo?.startsWith("/invite/")
    ? t`Use the email address that received the invitation.`
    : returnTo?.startsWith("/oauth/consent?")
      ? t`Next, you can connect the app.`
      : undefined;
  const errorText = error && t(error);

  return (
    <div
      className={cn("flex flex-col gap-4 sm:gap-6 w-full", className)}
      {...props}
    >
      {/* A document navigation, not a <Link>: "/" inside the SPA is a
          protected route, and only a request that reaches the edge router
          can be answered with the marketing home page. */}
      <div className="flex justify-center">
        <a
          // While disabled, the same attributes a disabled <Link> renders
          href={isDisabled ? undefined : "/"}
          role={isDisabled ? "link" : undefined}
          aria-disabled={isDisabled || undefined}
          aria-label={t`Go to homepage`}
          className={cn(focusRing, "aria-disabled:opacity-50")}
        >
          <img src="/logo512.png" alt="" className="h-10 w-10" />
        </a>
      </div>

      {notice && step === "method" && (
        <p className="text-center text-sm text-muted-foreground">{notice}</p>
      )}

      {/* Step: Method Selection */}
      {step === "method" && (
        <MethodSelection
          isSignup={isSignup}
          hint={hint}
          error={errorText}
          isDisabled={isDisabled}
          emailMethodRef={emailMethodRef}
          onEmailClick={goToEmailStep}
          onSuccess={onAuthSuccess}
          onError={setError}
          onLoadingChange={setChildBusy}
          returnTo={returnTo}
        />
      )}

      {/* Step: Email Input */}
      {step === "email" && (
        <EmailInput
          email={email}
          isSignup={isSignup}
          hint={hint}
          error={errorText}
          isDisabled={isDisabled}
          onEmailChange={handleEmailChange}
          onSubmit={sendOtp}
          onBack={backToMethodStep}
        />
      )}

      {/* Step: OTP Verification */}
      {step === "otp" && otpRequest && (
        <OtpStep
          request={otpRequest}
          error={errorText}
          isDisabled={isDisabled}
          onRequestChange={updateOtpRequest}
          onSuccess={onAuthSuccess}
          onLoadingChange={setChildBusy}
          onBack={backToEmailStep}
        />
      )}
    </div>
  );
}

// Step 1: Method Selection
interface MethodSelectionProps {
  isSignup: boolean;
  hint?: string;
  error: string | null;
  isDisabled: boolean;
  emailMethodRef: RefObject<HTMLButtonElement | null>;
  onEmailClick: () => void;
  onSuccess: () => void;
  onError: (error: MessageDescriptor | null) => void;
  onLoadingChange: (loading: boolean) => void;
  returnTo?: string;
}

function MethodSelection({
  isSignup,
  hint,
  error,
  isDisabled,
  emailMethodRef,
  onEmailClick,
  onSuccess,
  onError,
  onLoadingChange,
  returnTo,
}: MethodSelectionProps) {
  const { t } = useLingui();
  const heading = isSignup ? t`Create your account` : t`Log in to ${APP_NAME}`;

  const socialProviders = useSocialProviders();

  return (
    <div className="flex flex-col gap-6">
      <div className="text-center">
        <h1 className="text-2xl font-bold">{heading}</h1>
        {hint && (
          <p className="text-muted-foreground mt-1 text-balance">{hint}</p>
        )}
      </div>

      <div className="flex flex-col gap-3">
        {socialProviders.includes("google") && (
          <GoogleLogin
            onError={onError}
            isDisabled={isDisabled}
            onLoadingChange={onLoadingChange}
            returnTo={returnTo}
          />
        )}

        <Button
          ref={emailMethodRef}
          type="button"
          className="w-full max-sm:h-11"
          onClick={onEmailClick}
          disabled={isDisabled}
        >
          <Mail className="mr-2 h-4 w-4" />
          <Trans>Continue with email</Trans>
        </Button>

        {/* Passkey only available for login (requires existing account) */}
        {!isSignup && (
          <PasskeyLogin
            onSuccess={onSuccess}
            onError={onError}
            onLoadingChange={onLoadingChange}
            isDisabled={isDisabled}
          />
        )}
        {error && <FormError>{error}</FormError>}
      </div>

      {/* Account switch link */}
      <p className="text-sm text-muted-foreground text-center">
        {isSignup ? t`Already have an account?` : t`Don’t have an account?`}{" "}
        <Link
          to={isSignup ? "/login" : "/signup"}
          search={{ returnTo }}
          disabled={isDisabled}
          className={cn(
            focusRing,
            "font-medium text-primary underline-offset-4 hover:underline aria-disabled:opacity-50",
          )}
        >
          {isSignup ? t`Log in` : t`Sign up`}
        </Link>
      </p>
    </div>
  );
}

// Step 2: Email Input
interface EmailInputProps {
  email: string;
  isSignup: boolean;
  hint?: string;
  error: string | null;
  isDisabled: boolean;
  onEmailChange: (email: string) => void;
  onSubmit: (e?: SubmitEvent) => void;
  onBack: () => void;
}

function EmailInput({
  email,
  isSignup,
  hint,
  error,
  isDisabled,
  onEmailChange,
  onSubmit,
  onBack,
}: EmailInputProps) {
  const { t } = useLingui();
  const emailId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  // Disabling the focused input drops focus to the body. Give it back after a failure.
  useEffect(() => {
    if (!isDisabled && document.activeElement === document.body) {
      inputRef.current?.focus();
    }
  }, [isDisabled]);

  return (
    <div className="flex flex-col gap-6">
      <div className="text-center">
        <h1 className="text-2xl font-bold">
          <Trans>What’s your email address?</Trans>
        </h1>
        {hint && (
          <p
            id={`${emailId}-hint`}
            className="text-muted-foreground mt-1 text-balance"
          >
            {hint}
          </p>
        )}
      </div>

      <form onSubmit={onSubmit} className="flex flex-col gap-3">
        <label htmlFor={emailId} className="sr-only">
          <Trans>Email address</Trans>
        </label>
        <Input
          id={emailId}
          ref={inputRef}
          type="email"
          placeholder={t`Enter your email address...`}
          value={email}
          onChange={(e) => onEmailChange(e.target.value)}
          disabled={isDisabled}
          autoComplete="email"
          aria-describedby={
            [error && `${emailId}-error`, hint && `${emailId}-hint`]
              .filter(Boolean)
              .join(" ") || undefined
          }
          // Sole field of the email step; see otp-verification.tsx.
          // oxlint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          required
          className="max-sm:h-11"
        />
        {error && <FormError id={`${emailId}-error`}>{error}</FormError>}
        <Button
          type="submit"
          variant="default"
          className="w-full max-sm:h-11"
          disabled={isDisabled || !email.trim()}
        >
          <Trans>Continue with email</Trans>
        </Button>
      </form>

      <BackButton onClick={onBack} disabled={isDisabled}>
        {isSignup ? t`Back to sign up` : t`Back to login`}
      </BackButton>
    </div>
  );
}

// Step 3: OTP Verification
interface OtpStepProps extends ComponentProps<typeof OtpVerification> {
  /** Of what follows a correct code. `OtpVerification` shows its own. */
  error: string | null;
  onBack: () => void;
}

function OtpStep({ error, onBack, ...props }: OtpStepProps) {
  const { email } = props.request;
  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <div className="text-center">
        {/* Don't claim an email was sent: the API reports success even when
            delivery fails, or is skipped in local development. */}
        <h1 className="text-2xl font-bold">
          <Trans>Enter your code</Trans>
        </h1>
        <p className="text-muted-foreground mt-1">
          <Trans>
            Use the 6-digit code for{" "}
            <strong className="block wrap-anywhere">{email}</strong>
          </Trans>
        </p>
      </div>

      <OtpVerification {...props} />
      {error && <FormError>{error}</FormError>}

      <BackButton onClick={onBack} disabled={props.isDisabled}>
        <Trans>Back to email</Trans>
      </BackButton>
    </div>
  );
}

function FormError(props: Pick<ComponentProps<"p">, "children" | "id">) {
  return (
    <p
      role="alert"
      className="text-center text-sm text-balance text-destructive"
      {...props}
    />
  );
}

function BackButton({
  children,
  ...props
}: Pick<ComponentProps<"button">, "children" | "disabled" | "onClick">) {
  return (
    <button
      type="button"
      className={cn(
        focusRing,
        "flex self-start items-center gap-1 max-sm:min-h-11 text-sm text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50",
      )}
      {...props}
    >
      <ArrowLeft className="h-4 w-4" />
      {children}
    </button>
  );
}
