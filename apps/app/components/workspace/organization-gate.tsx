import { Trans } from "@lingui/react/macro";
import { useParams, useRouter, useRouterState } from "@tanstack/react-router";
import { createContext, type ReactNode, use, useEffect, useState } from "react";

import { useDocumentTitleWorkspace } from "#components/document-title";
import { NotFound } from "#components/not-found";
import { rememberOrganization } from "#lib/last-organization";
import { getOrganizationLabel } from "#lib/organization-names";
import { useOrganizationsQuery } from "#lib/queries/organization";
import { type TenantScope, useSessionQuery } from "#lib/queries/session";

const TenantScopeContext = createContext<TenantScope | null>(null);

/** The user and the organization in the URL, for the pages under its slug. */
export function useTenantScope(): TenantScope {
  const scope = use(TenantScopeContext);
  if (!scope) throw new Error("This page is not under $organizationSlug");
  return scope;
}

/**
 * Finds the organization of the URL in the user's list, which the guard refetches
 * before a slug counts as missing from it. A missing slug gets the same answer
 * whether or not the organization exists.
 */
export function OrganizationGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { organizationSlug: slug } = useParams({
    from: "/(app)/$organizationSlug",
  });
  const { data: session } = useSessionQuery();
  const userId = session?.user.id;
  const { data: organizations = [] } = useOrganizationsQuery(userId);

  const [last, setLast] = useState<{ slug: string; id: string }>();
  const matched = organizations.find((o) => o.slug === slug);
  // Renamed, here or by someone else: the page stays, and its URL follows. Not if
  // another organization has the slug now.
  const renamed =
    !matched && last?.slug === slug
      ? organizations.find(({ id }) => id === last.id)
      : undefined;
  const organization = matched ?? renamed;
  const organizationId = organization?.id;

  // From here, because the shell's `current` also names one on personal pages
  useDocumentTitleWorkspace(
    organization && getOrganizationLabel(organization, organizations),
  );

  if (matched && (last?.slug !== slug || last.id !== matched.id)) {
    setLast({ slug, id: matched.id });
  } else if (last && !organization) {
    setLast(undefined); // Its page is closed, so a rename from now on is not followed
  }

  // Only without a match, or each navigation would render the page being left again
  const isNavigating = useRouterState({
    select: (state) => !matched && state.isLoading,
  });
  const newSlug = renamed?.slug;
  useEffect(() => {
    // Not before the next page is open, or this would change its URL instead
    if (!newSlug || isNavigating) return;
    void router.navigate({
      to: ".",
      params: (params) => ({ ...params, organizationSlug: newSlug }),
      search: true,
      hash: true,
      replace: true,
      resetScroll: false,
    });
  }, [newSlug, isNavigating, router]);

  // An effect, because a guard also runs to preload a page that is never opened
  useEffect(() => {
    if (userId && organizationId) rememberOrganization(userId, organizationId);
  }, [userId, organizationId]);

  if (!userId || !organizationId) {
    // While navigating, it was left or deleted, and the next page is on its way
    return isNavigating ? (
      <p className="p-6 text-sm text-muted-foreground">
        <Trans>Loading...</Trans>
      </p>
    ) : (
      <NotFound />
    );
  }

  return (
    // The router keeps a page mounted when only the slug changes. Keyed, so that a
    // draft, an open dialog or a pending change does not end up under another
    // organization. By the ID, which a new slug does not change.
    <TenantScopeContext
      key={`${userId}:${organizationId}`}
      value={{ userId, organizationId }}
    >
      {children}
    </TenantScopeContext>
  );
}
