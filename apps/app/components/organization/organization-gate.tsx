import { useRouter } from "@tanstack/react-router";
import { createContext, type ReactNode, use, useEffect } from "react";

import {
  hasActiveOrganization,
  useOrganizationsQuery,
} from "#lib/queries/organization";
import { type TenantScope, useSessionQuery } from "#lib/queries/session";

const TenantScopeContext = createContext<TenantScope | null>(null);

/** The user and their active organization, for the pages in `(app)`. */
export function useTenantScope(): TenantScope {
  const scope = use(TenantScopeContext);
  if (!scope) throw new Error("OrganizationGate is missing");
  return scope;
}

/**
 * Applies the rule of `beforeLoad` to the mounted pages: a refetch can find that
 * the user was removed from the organization, or that another tab switched to one
 * the list does not have yet. The guard then decides on fresh data, and either
 * redirects or brings the pages back.
 */
export function OrganizationGate({ children }: { children: ReactNode }) {
  const { data: session } = useSessionQuery();
  const { data: organizations } = useOrganizationsQuery(session?.user.id);
  const router = useRouter();
  const isAllowed = hasActiveOrganization(session, organizations);

  const userId = session?.user.id;
  const organizationId = session?.session.activeOrganizationId;

  // Not on every new `session`: each refetch creates one, because of its dates,
  // and the guard refetches it, which would never end.
  useEffect(() => {
    if (!isAllowed) void router.invalidate();
  }, [isAllowed, userId, organizationId, router]);

  if (!isAllowed || !userId || !organizationId) {
    return <p className="p-6 text-sm text-muted-foreground">Loading...</p>;
  }

  return (
    <TenantScopeContext value={{ userId, organizationId }}>
      {children}
    </TenantScopeContext>
  );
}
