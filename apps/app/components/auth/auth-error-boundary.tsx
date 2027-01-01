import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@repo/ui";
import {
  useQueryClient,
  useQueryErrorResetBoundary,
} from "@tanstack/react-query";
import { useMatches, useRouter } from "@tanstack/react-router";
import { AlertCircle } from "lucide-react";
import { ErrorBoundary } from "react-error-boundary";

import { useDocumentTitle } from "#components/document-title";
import { getUiMessage } from "#lib/error-messages";
import { isModuleLoadError, isUnauthenticatedError } from "#lib/errors";
import { translate } from "#lib/i18n";
import { revalidateSession, sessionQueryKey } from "#lib/queries/session";

interface ResetProps {
  resetErrorBoundary: () => void;
}

// Fallback for auth errors in protected routes
function AuthErrorFallback({ resetErrorBoundary }: ResetProps) {
  const { t } = useLingui();
  useDocumentTitle(t`Authentication required`);
  const queryClient = useQueryClient();

  const handleRetry = () => {
    queryClient.resetQueries({ queryKey: sessionQueryKey });
    resetErrorBoundary();
  };

  const handleSignIn = () => {
    queryClient.removeQueries({ queryKey: sessionQueryKey });
    const { pathname, search, hash } = window.location;
    const returnTo = encodeURIComponent(pathname + search + hash);
    window.location.href = `/login?returnTo=${returnTo}`;
  };

  return (
    <main className="flex min-h-svh flex-col items-center justify-center p-6">
      <div className="mx-auto max-w-md text-center">
        <AlertCircle className="mx-auto mb-4 h-12 w-12 text-destructive" />
        <h1 className="mb-2 text-2xl font-bold">
          <Trans>Authentication required</Trans>
        </h1>
        <p className="mb-6 text-muted-foreground">
          <Trans>Please sign in to access this page.</Trans>
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <Button
            variant="outline"
            size="lg"
            className="max-sm:h-11"
            onClick={handleRetry}
          >
            <Trans>Try again</Trans>
          </Button>
          <Button size="lg" className="max-sm:h-11" onClick={handleSignIn}>
            <Trans>Sign in</Trans>
          </Button>
        </div>
      </div>
    </main>
  );
}

interface ErrorFallbackProps {
  error: unknown;
  resetErrorBoundary: () => void;
}

// Generic error fallback for non-auth errors
function GenericErrorFallback({
  error,
  resetErrorBoundary,
}: ErrorFallbackProps) {
  const { t, i18n } = useLingui();
  useDocumentTitle(t`Something went wrong`);
  // The router keeps a failed import, so rendering again cannot help
  const needsReload = isModuleLoadError(error);

  return (
    <main className="flex min-h-svh flex-col items-center justify-center p-6">
      <div className="mx-auto max-w-md text-center">
        <AlertCircle className="mx-auto mb-4 h-12 w-12 text-destructive" />
        <h1 className="mb-2 text-2xl font-bold">
          <Trans>Something went wrong</Trans>
        </h1>
        <p className="mb-6 text-muted-foreground">
          {needsReload
            ? t`This page could not be loaded. Check your connection, then reload the page.`
            : translate(
                i18n,
                // The usual fallback would repeat the heading
                getUiMessage(
                  error,
                  msg`Try again. If the problem continues, reload the page.`,
                ),
              )}
        </p>
        <Button
          size="lg"
          className="max-sm:h-11"
          onClick={
            needsReload ? () => window.location.reload() : resetErrorBoundary
          }
        >
          {needsReload ? t`Reload page` : t`Try again`}
        </Button>
      </div>
    </main>
  );
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

// Routes auth errors to AuthErrorFallback, others to GenericErrorFallback
function AuthAwareErrorFallback({
  error,
  resetErrorBoundary,
}: ErrorFallbackProps) {
  return isUnauthenticatedError(error) ? (
    <AuthErrorFallback resetErrorBoundary={resetErrorBoundary} />
  ) : (
    <GenericErrorFallback
      error={error}
      resetErrorBoundary={resetErrorBoundary}
    />
  );
}

// `errorComponent` of protected routes: a guard's request failed, so nothing is
// known about the user. Asks again instead of guessing.
export function RouteError({ error }: { error: unknown }) {
  const queryClient = useQueryClient();
  const router = useRouter();

  return (
    <AuthAwareErrorFallback
      error={error}
      resetErrorBoundary={() => void revalidateSession(queryClient, router)}
    />
  );
}

// Without them, the error of a page would stay on screen after the user goes back.
// Not the location, which changes while the outlet still has the page that failed.
const useResetKeys = () => [
  useMatches({ select: (matches) => matches.at(-1)?.id }),
];

// Auth error boundary for protected routes only.
// Catches auth errors (tRPC UNAUTHORIZED or HTTP 401) and shows recovery UI.
// 403 (forbidden) falls through to generic handler since user IS authenticated.
export function AuthErrorBoundary({ children }: ErrorBoundaryProps) {
  const queryClient = useQueryClient();
  const { reset } = useQueryErrorResetBoundary();

  return (
    <ErrorBoundary
      FallbackComponent={AuthAwareErrorFallback}
      resetKeys={useResetKeys()}
      onReset={reset}
      onError={(error) => {
        console.error("Error caught by boundary:", error);
        if (isUnauthenticatedError(error)) {
          queryClient.removeQueries({ queryKey: sessionQueryKey });
        }
      }}
    >
      {children}
    </ErrorBoundary>
  );
}

// Generic error boundary for app root - no auth-specific handling
export function AppErrorBoundary({ children }: ErrorBoundaryProps) {
  const { reset } = useQueryErrorResetBoundary();

  return (
    <ErrorBoundary
      FallbackComponent={GenericErrorFallback}
      resetKeys={useResetKeys()}
      onReset={reset}
      onError={(error) => console.error("Uncaught error:", error)}
    >
      {children}
    </ErrorBoundary>
  );
}
