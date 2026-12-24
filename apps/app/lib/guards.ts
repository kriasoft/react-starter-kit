/** @file Route guards, for `beforeLoad`. */

import type { QueryClient } from "@tanstack/react-query";
import { redirect } from "@tanstack/react-router";

import {
  hasActiveOrganization,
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
 * Whether the user may enter the app, see `hasActiveOrganization()`. Only fresh
 * data can deny it, because another tab can have created or joined the
 * organization. A failed request throws: it does not mean that there is none.
 */
export async function canEnterApp(args: GuardArgs): Promise<boolean> {
  const { queryClient } = args.context;
  const session = await requireSession(args);
  const organizations = await queryClient.query({
    ...organizationsQueryOptions(session.user.id),
    staleTime: "static",
  });
  if (hasActiveOrganization(session, organizations)) return true;

  // The user can have changed as well.
  const freshSession = await requireSession(args, { fresh: true });
  return hasActiveOrganization(
    freshSession,
    await queryClient.query({
      ...organizationsQueryOptions(freshSession.user.id),
      staleTime: 0,
    }),
  );
}
