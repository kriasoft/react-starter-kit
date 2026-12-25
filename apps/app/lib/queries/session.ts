/**
 * @file Session state, owned by TanStack Query alone. Never read the session
 * from `auth.getSession()` or storage directly – a second copy is what lets the
 * UI disagree with the server about who is signed in.
 */

import type { QueryClient } from "@tanstack/react-query";
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { auth, type Session, type User } from "../auth";
import { retryUnlessDenied } from "../errors";
import { forUser } from "../for-user";

export interface SessionData {
  user: User;
  session: Session;
}

/**
 * What a tenant read depends on. The user ID separates cache entries, because an
 * expired session, or another tab signing in as someone else, changes the user
 * without clearing the cache. Requests send it too, as the user they expect: see
 * `forUser()`. The API still takes the actual user from the session.
 */
export interface TenantScope {
  userId: string;
  organizationId: string;
}

export const sessionQueryKey = ["auth", "session"] as const;

// Returns null when unauthenticated (not an error condition).
export function sessionQueryOptions() {
  return queryOptions<SessionData | null>({
    queryKey: sessionQueryKey,
    queryFn: async () => {
      const response = await auth.getSession();
      if (response.error) {
        throw response.error;
      }
      return response.data;
    },
    // Shorter freshness than global 2min – auth state should stay current
    staleTime: 30_000,
    // "always", not the default `true`, which honours staleTime: another tab can
    // switch the organization or sign out, however fresh this copy is. Despite the
    // name, TanStack Query refetches when the tab becomes visible again, not when
    // a window that was visible all along gets the focus.
    refetchOnWindowFocus: "always",
    retry: retryUnlessDenied,
  });
}

export function useSessionQuery() {
  return useQuery(sessionQueryOptions());
}

export function getCachedSession(
  queryClient: QueryClient,
): SessionData | null | undefined {
  return queryClient.getQueryData(sessionQueryKey);
}

/**
 * Whether the cached session is this user's. Check it in a mutation before
 * `revalidateSession()`: the mutation can outlive an account change, and would
 * then unmount the next user's page.
 */
export function isCurrentUser(
  queryClient: QueryClient,
  userId: string | undefined,
): boolean {
  return (
    userId !== undefined && getCachedSession(queryClient)?.user.id === userId
  );
}

/**
 * Both fields must be present: a response carrying only one is not a session
 * anyone is authenticated by. Every auth decision goes through this.
 */
export function isValidSession(
  session: SessionData | null | undefined,
): session is SessionData {
  return session?.user != null && session?.session != null;
}

/** Changes the user's name. `userId` is the user on the page. */
export async function updateUserName(userId: string, name: string) {
  const { error } = await auth.updateUser({
    name,
    fetchOptions: { headers: forUser(userId) },
  });
  if (error) throw error;
}

/** Ends every session of the user except this one. `userId` is the user on the page. */
export async function revokeOtherSessions(userId: string) {
  const { error } = await auth.revokeOtherSessions({
    fetchOptions: { headers: forUser(userId) },
  });
  if (error) throw error;
}

/**
 * Ends the server session, then clears the cache and hard-redirects.
 *
 * Better Auth resolves with `{ error }` rather than throwing, so the result is
 * checked: signing out locally on a failed request would show a signed-out UI
 * over a session the server still honours, and the login guard would send the
 * user straight back in.
 *
 * `setQueryData(null)` rather than `invalidateQueries` – a session is binary,
 * so there is nothing worth refetching. The redirect then drops all in-memory
 * state, atoms and component state alike, so nothing reaches the next user.
 *
 * `returnTo` is the page to open after the next sign-in, for a user who has to
 * change accounts to use it.
 */
export function useSignOut() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (_: { returnTo: string } | void) => {
      const { error } = await auth.signOut();
      if (error) throw error;
    },
    onSuccess: (_, options) => {
      queryClient.setQueryData(sessionQueryKey, null);
      window.location.href = options
        ? `/login?returnTo=${encodeURIComponent(options.returnTo)}`
        : "/login";
    },
  });
}

/**
 * Empties the session cache and re-runs the router guards after an auth change.
 * Not `invalidateQueries`, so `beforeLoad` sees `undefined` and fetches rather
 * than reusing the old session. Not `removeQueries` either: it does not notify
 * mounted components, which would go on showing the old session.
 */
export async function revalidateSession(
  queryClient: QueryClient,
  router: { invalidate: () => Promise<void> },
) {
  // Not awaited: `beforeLoad` joins the request this starts, and handles it.
  void queryClient.resetQueries({ queryKey: sessionQueryKey });
  await router.invalidate();
}
