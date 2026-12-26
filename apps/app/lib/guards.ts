/** @file Route guards, for `beforeLoad`. */

import type { QueryClient } from "@tanstack/react-query";
import { redirect } from "@tanstack/react-router";

import {
  type Organization,
  organizationsQueryOptions,
} from "./queries/organization";
import {
  isValidSession,
  type SessionData,
  sessionQueryOptions,
} from "./queries/session";

interface GuardArgs {
  context: { queryClient: QueryClient };
  location: { href: string };
}

/**
 * The session, or a redirect to the login page. Cache-first, to make navigation
 * instant.
 */
export async function requireSession(
  { context: { queryClient }, location }: GuardArgs,
  { fresh = false } = {},
): Promise<SessionData> {
  const session = await queryClient.query({
    ...sessionQueryOptions(),
    staleTime: fresh ? 0 : "static",
  });

  if (!isValidSession(session)) {
    throw redirect({ to: "/login", search: { returnTo: location.href } });
  }
  return session;
}

/**
 * The user and their organizations. Cache-first, unless the cached list fails
 * `isEnough`: only fresh data can deny entry, because another tab can have created
 * or joined an organization. A failed request throws: it does not mean that there
 * is none.
 */
export async function loadOrganizations(
  args: GuardArgs,
  isEnough: (organizations: readonly Organization[]) => boolean,
): Promise<{ userId: string; organizations: Organization[] }> {
  const { queryClient } = args.context;
  const { user } = await requireSession(args);
  const options = organizationsQueryOptions(user.id);
  const isCached = queryClient.getQueryData(options.queryKey) !== undefined;
  const organizations = await queryClient.query({
    ...options,
    staleTime: "static",
  });
  // A list fetched just now is fresh. The API refuses it if the user has changed.
  if (!isCached || isEnough(organizations)) {
    return { userId: user.id, organizations };
  }

  // The user can have changed as well.
  const { user: freshUser } = await requireSession(args, { fresh: true });
  return {
    userId: freshUser.id,
    organizations: await queryClient.query({
      ...organizationsQueryOptions(freshUser.id),
      staleTime: 0,
    }),
  };
}

/**
 * The rule for entering the app, and for leaving the onboarding page. One for the
 * guards and the mounted pages, or they could redirect to each other forever.
 */
export function canEnterApp(
  organizations: readonly Organization[] | undefined,
): boolean {
  return organizations !== undefined && organizations.length > 0;
}

/** `canEnterApp()`, for guards. */
export async function hasOrganization(args: GuardArgs): Promise<boolean> {
  const { organizations } = await loadOrganizations(args, canEnterApp);
  return canEnterApp(organizations);
}
