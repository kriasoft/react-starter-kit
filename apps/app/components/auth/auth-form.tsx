import { Button, Input, cn } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Mail } from "lucide-react";
import { useId, type ComponentProps, type SubmitEvent } from "react";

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
}

export function AuthForm({
  className,
  onSuccess,
  mode = "login",
  returnTo,
  ...props
}: AuthFormProps) {
  const {
    step,
    email,
    isDisabled,
    error,
    changeEmail,
    onAuthSuccess,
    setError,
    sendOtp,
    goToEmailStep,
    goToMethodStep,
    resetToEmail,
    setChildBusy,
    mode: formMode,
  } = useAuthForm({ onSuccess, mode });

  // Clear error when user changes email
  const handleEmailChange = (value: string) => {
    if (error) setError(null);
    changeEmail(value);
  };

  // Voluntary back from OTP clears error; forced back (via onCancel) preserves it
  const handleOtpBack = () => {
    setError(null);
    resetToEmail();
  };

  const isSignup = formMode === "signup";
  // From the path alone, so it does not reveal whether the invitation exists
  const hint = returnTo?.startsWith("/invite/")
    ? "Use the email address that received the invitation."
    : undefined;

  return (
    <div className={cn("flex flex-col gap-6 w-full", className)} {...props}>
      {/* A document navigation, not a <Link>: "/" inside the SPA is the
          protected dashboard, and only a request that reaches the edge router
          can be answered with the marketing home page. */}
      <div className="flex justify-center">
        <a
          // While disabled, the same attributes a disabled <Link> renders
          href={isDisabled ? undefined : "/"}
          role={isDisabled ? "link" : undefined}
          aria-disabled={isDisabled || undefined}
          aria-label="Go to homepage"
          className={cn(focusRing, "aria-disabled:opacity-50")}
        >
          <img src="/logo512.png" alt="" className="h-10 w-10" />
        </a>
      </div>

      {/* Error message - role="alert" ensures screen readers announce it */}
      {error && (
        <div
          role="alert"
          className="rounded-md bg-destructive/10 p-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      {/* Step: Method Selection */}
      {step === "method" && (
        <MethodSelection
          isSignup={isSignup}
          hint={hint}
          isDisabled={isDisabled}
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
          isDisabled={isDisabled}
          onEmailChange={handleEmailChange}
          onSubmit={sendOtp}
          onBack={goToMethodStep}
        />
      )}

      {/* Step: OTP Verification */}
      {step === "otp" && (
        <OtpStep
          email={email}
          isDisabled={isDisabled}
          onSuccess={onAuthSuccess}
          onError={setError}
          onLoadingChange={setChildBusy}
          onBack={handleOtpBack}
          onCancel={resetToEmail}
        />
      )}
    </div>
  );
}

// Step 1: Method Selection
interface MethodSelectionProps {
  isSignup: boolean;
  hint?: string;
  isDisabled: boolean;
  onEmailClick: () => void;
  onSuccess: () => void;
  onError: (error: string | null) => void;
  onLoadingChange: (loading: boolean) => void;
  returnTo?: string;
}

function MethodSelection({
  isSignup,
  hint,
  isDisabled,
  onEmailClick,
  onSuccess,
  onError,
  onLoadingChange,
  returnTo,
}: MethodSelectionProps) {
  const heading = isSignup ? "Create your account" : `Log in to ${APP_NAME}`;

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
          type="button"
          // Signup has no passkey, so email is its primary action. Login keeps passkey primary.
          variant={isSignup ? "default" : "outline"}
          className="w-full max-sm:h-11"
          onClick={onEmailClick}
          disabled={isDisabled}
        >
          <Mail className="mr-2 h-4 w-4" />
          Continue with email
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
      </div>

      {/* Account switch link */}
      <p className="text-sm text-muted-foreground text-center">
        {isSignup ? "Already have an account?" : "Don't have an account?"}{" "}
        <Link
          to={isSignup ? "/login" : "/signup"}
          search={{ returnTo }}
          disabled={isDisabled}
          className={cn(
            focusRing,
            "font-medium text-primary underline-offset-4 hover:underline aria-disabled:opacity-50",
          )}
        >
          {isSignup ? "Log in" : "Sign up"}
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
  isDisabled: boolean;
  onEmailChange: (email: string) => void;
  onSubmit: (e?: SubmitEvent) => void;
  onBack: () => void;
}

function EmailInput({
  email,
  isSignup,
  hint,
  isDisabled,
  onEmailChange,
  onSubmit,
  onBack,
}: EmailInputProps) {
  const emailId = useId();

  return (
    <div className="flex flex-col gap-6">
      <div className="text-center">
        <h1 className="text-2xl font-bold">What's your email address?</h1>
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
          Email address
        </label>
        <Input
          id={emailId}
          type="email"
          placeholder="Enter your email address..."
          value={email}
          onChange={(e) => onEmailChange(e.target.value)}
          disabled={isDisabled}
          autoComplete="email"
          aria-describedby={hint && `${emailId}-hint`}
          // Sole field of the email step; see otp-verification.tsx.
          // oxlint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          required
          className="max-sm:h-11"
        />
        <Button
          type="submit"
          variant="default"
          className="w-full max-sm:h-11"
          disabled={isDisabled || !email.trim()}
        >
          Continue with email
        </Button>
      </form>

      <BackButton onClick={onBack} disabled={isDisabled}>
        Back to {isSignup ? "sign up" : "login"}
      </BackButton>
    </div>
  );
}

// Step 3: OTP Verification
interface OtpStepProps {
  email: string;
  isDisabled: boolean;
  onSuccess: () => void;
  onError: (error: string | null) => void;
  onLoadingChange: (loading: boolean) => void;
  onBack: () => void;
  onCancel: () => void;
}

function OtpStep({
  email,
  isDisabled,
  onSuccess,
  onError,
  onLoadingChange,
  onBack,
  onCancel,
}: OtpStepProps) {
  return (
    <div className="flex flex-col gap-6">
      <div className="text-center">
        {/* Don't claim an email was sent: the API reports success even when
            delivery fails, or is skipped in local development. */}
        <h1 className="text-2xl font-bold">Enter your code</h1>
        <p className="text-muted-foreground mt-1">
          Use the 6-digit email code for{" "}
          <strong className="inline-block max-w-full wrap-anywhere">
            {email}
          </strong>
        </p>
      </div>

      <OtpVerification
        email={email}
        onSuccess={onSuccess}
        onError={onError}
        onLoadingChange={onLoadingChange}
        onCancel={onCancel}
        isDisabled={isDisabled}
      />

      <BackButton onClick={onBack} disabled={isDisabled}>
        Back to email
      </BackButton>
    </div>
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
