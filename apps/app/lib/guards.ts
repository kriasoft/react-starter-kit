/** @file Route guards, for `beforeLoad`. */

import { noop, type QueryClient } from "@tanstack/react-query";
import { isRedirect, redirect } from "@tanstack/react-router";

import type { Organization } from "./organization-names";
import { socialProvidersQueryOptions } from "./queries/config";
import { organizationsQueryOptions } from "./queries/organization";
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
 * For the login and signup pages: sends a signed-in user to `returnTo`. A failed
 * session check still shows the form.
 */
export async function redirectSignedInUser({
  context: { queryClient },
  search,
}: Pick<GuardArgs, "context"> & {
  search: { returnTo?: string };
}): Promise<void> {
  // Overlap this request with the session check, then render the form once.
  const socialProviders = queryClient
    .query(socialProvidersQueryOptions())
    .catch(noop);

  try {
    const session = await queryClient.query(sessionQueryOptions());
    if (isValidSession(session)) {
      throw redirect({ href: search.returnTo ?? "/" });
    }
  } catch (error) {
    // Anything else shows the form, even a `returnTo` that `redirect()` cannot
    // put in a header, such as "/acme#✓".
    if (isRedirect(error)) throw error;
  }

  await socialProviders;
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
  const { queryKey } = organizationsQueryOptions(user.id);
  const cached = queryClient.getQueryData(queryKey);
  if (cached && isEnough(cached)) {
    return { userId: user.id, organizations: cached };
  }

  // The user can have changed since the list was cached. Without a list, the API
  // refuses the request if they have.
  const userId = cached
    ? (await requireSession(args, { fresh: true })).user.id
    : user.id;
  return {
    userId,
    organizations: await queryClient.query({
      ...organizationsQueryOptions(userId),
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
