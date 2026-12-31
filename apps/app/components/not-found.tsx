import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { useDocumentTitle } from "#components/document-title";

/** For an address that no route matches. Brings the `<main>` that a layout would. */
export function NotFoundPage() {
  return (
    <main className="flex min-h-svh flex-col justify-center">
      <NotFound />
    </main>
  );
}

/**
 * For a page that finds out itself that it does not exist. The same words as above,
 * because it must not tell an unknown organization from one without access.
 */
export function NotFound() {
  const { t } = useLingui();
  useDocumentTitle(t`Page not found`);

  return (
    <div className="flex min-h-[75svh] flex-col items-center justify-center p-6">
      <div className="mx-auto max-w-md text-center">
        <h1 className="mb-2 text-2xl font-bold">
          <Trans>Page not found</Trans>
        </h1>
        <p className="mb-6 text-muted-foreground">
          <Trans>
            This page doesn’t exist, or you don’t have access to it.
          </Trans>
        </p>
        <Button asChild size="lg" className="max-sm:h-11">
          <Link to="/">
            <Trans>Go home</Trans>
          </Link>
        </Button>
      </div>
    </div>
  );
}
