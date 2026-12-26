/**
 * @file Invitations: the pending ones of an organization, the ones the user
 * received, and the one a link points to.
 *
 * Changes go through Better Auth's organization plugin, which enforces who may
 * make them. The lists go through tRPC, because the plugin's own mix in
 * invitations that can no longer be used.
 */

import {
  type QueryClient,
  queryOptions,
  skipToken,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import { auth } from "../auth";
import { getErrorStatus, retryUnlessDenied } from "../errors";
import { forUser } from "../for-user";
import { trpcClient } from "../trpc";
import { billingQueryKey } from "./billing";
import {
  activateOrganizationMutationKey,
  membersQueryKey,
  organizationsQueryKey,
  organizationsQueryOptions,
} from "./organization";
import {
  getCachedSession,
  isCurrentUser,
  revalidateSession,
  sessionQueryKey,
  type TenantScope,
} from "./session";

export const pendingInvitationsQueryKey = ["invitation", "pending"] as const;
export const receivedInvitationsQueryKey = ["invitation", "received"] as const;
export const invitationQueryKey = ["invitation", "detail"] as const;

/**
 * Pending invitations of the organization in scope, and whether the user may
 * manage them. For a member who may not, the list is empty.
 */
export function pendingInvitationsQueryOptions({
  userId,
  organizationId,
}: TenantScope) {
  return queryOptions({
    queryKey: [
      ...pendingInvitationsQueryKey,
      { userId, organizationId },
    ] as const,
    queryFn: () =>
      trpcClient.invitation.listPending.query(
        { organizationId },
        { context: { userId } },
      ),
    staleTime: 0, // Someone can accept, and the user can lose access, at any time
    retry: retryUnlessDenied,
  });
}

export function usePendingInvitationsQuery(scope: TenantScope) {
  return useQuery(pendingInvitationsQueryOptions(scope));
}

/**
 * For `onSettled`. Whatever the answer, the lists may be out of date: a refusal
 * can mean that the person was invited, or has joined, or that the plan has changed,
 * in the meantime.
 */
export function useInvalidateMembership() {
  const queryClient = useQueryClient();
  return () => {
    // Not awaited, or a billing failure, with its retries, would hold up every change.
    void queryClient.invalidateQueries({ queryKey: billingQueryKey });
    return Promise.all([
      queryClient.invalidateQueries({ queryKey: pendingInvitationsQueryKey }),
      queryClient.invalidateQueries({ queryKey: membersQueryKey }),
    ]);
  };
}

/**
 * Invites an address, or sends its pending invitation again.
 *
 * Success does not mean that the email was sent: Better Auth only logs a failed
 * delivery.
 */
export function useInviteMember({ userId, organizationId }: TenantScope) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      email,
      resend,
    }: {
      email: string;
      resend: boolean;
    }) => {
      const { error } = await auth.organization.inviteMember({
        email,
        resend,
        role: "member", // The API refuses any other
        organizationId,
        fetchOptions: { headers: forUser(userId) },
      });
      if (error) throw error;
    },
    // The same as `useInvalidateMembership`, but waits only for the list, or the form
    // would take another address although the last place is gone. Not for the roster: a
    // slow one would hold back the confirmation, while the card may already say that
    // there are no free places.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: billingQueryKey });
      void queryClient.invalidateQueries({ queryKey: membersQueryKey });
      return queryClient.invalidateQueries({
        queryKey: pendingInvitationsQueryKey,
      });
    },
  });
}

export function useCancelInvitation(scope: TenantScope) {
  const queryClient = useQueryClient();
  const invalidateMembership = useInvalidateMembership();

  return useMutation({
    mutationFn: async ({ id }: { id: string; email: string }) => {
      const { error } = await auth.organization.cancelInvitation({
        invitationId: id,
        fetchOptions: { headers: forUser(scope.userId) },
      });
      if (error) throw error;
    },
    // Removed from the cache, not only refetched: until the refetch lands, the row
    // would offer a resend that the API refuses.
    onSuccess: async (_, { id }) => {
      const { queryKey } = pendingInvitationsQueryOptions(scope);
      // A refetch under way could bring the row back
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(
        queryKey,
        (data) =>
          data && {
            ...data,
            invitations: data.invitations.filter((row) => row.id !== id),
          },
      );
    },
    // Not awaited: the row is already gone, so the caller can move focus at once
    onSettled: () => {
      void invalidateMembership();
    },
  });
}

/** Invitations the user can accept. */
export function useReceivedInvitationsQuery(userId: string) {
  return useQuery({
    queryKey: [...receivedInvitationsQueryKey, userId] as const,
    queryFn: () =>
      trpcClient.invitation.listReceived.query(undefined, {
        context: { userId },
      }),
    staleTime: 0, // Someone can invite the user, or cancel, at any time
    retry: retryUnlessDenied,
  });
}

/** The invitation a link points to, as its recipient sees it. */
export function invitationQueryOptions(
  invitationId: string,
  userId: string | undefined,
) {
  return queryOptions({
    queryKey: [...invitationQueryKey, { userId, invitationId }] as const,
    queryFn: userId
      ? async () => {
          const response = await auth.organization.getInvitation({
            query: { id: invitationId },
            fetchOptions: { headers: forUser(userId) },
          });
          if (response.error) throw response.error;
          return response.data;
        }
      : skipToken,
    staleTime: 0, // It can be canceled or used at any time
    // A 400 is an answer too: the invitation can no longer be used.
    retry: (failureCount, error) =>
      getErrorStatus(error) !== 400 && retryUnlessDenied(failureCount, error),
  });
}

/**
 * Drops an answered invitation right away, or going back would offer it again.
 * Keeps the rest, because a mounted onboarding page can hold a draft.
 */
async function removeReceivedInvitation(
  queryClient: QueryClient,
  userId: string | undefined,
  invitationId: string,
) {
  const queryKey = [...receivedInvitationsQueryKey, userId] as const;
  await queryClient.cancelQueries({ queryKey });
  queryClient.setQueryData<{ id: string }[]>(queryKey, (invitations) =>
    invitations?.filter(({ id }) => id !== invitationId),
  );
  void queryClient.invalidateQueries({ queryKey });
}

interface InvitationSummary {
  id: string;
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
}

const acceptMutationKey = (userId: string | undefined) =>
  [...activateOrganizationMutationKey(userId), "invitation"] as const;

/**
 * Whether an acceptance is under way, up to the arrival on the next page.
 * The mutation's own state does not last that long: the page remounts when
 * `revalidateSession()` empties the session cache.
 */
export function useIsAcceptingInvitation(userId: string | undefined): boolean {
  return useIsMutating({ mutationKey: acceptMutationKey(userId) }) > 0;
}

/**
 * Joins the organization, which Better Auth also makes the active one, and opens
 * `returnTo`, or its Members page.
 *
 * An acceptance that reports a failure can have worked, because a response can
 * get lost and the organization is activated in a separate write. So look up the
 * membership, and activate the organization if there is one: the invitation is
 * used up, and a retry could only fail.
 */
export function useAcceptInvitation(
  userId: string | undefined,
  returnTo: string | undefined,
) {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationKey: acceptMutationKey(userId),
    mutationFn: async (invitation: InvitationSummary) => {
      const { organizationId } = invitation;
      const fetchOptions = { headers: forUser(userId) };
      try {
        const { error } = await auth.organization.acceptInvitation({
          invitationId: invitation.id,
          fetchOptions,
        });
        if (error) throw error;
      } catch (error) {
        // Checked before activating: the plugin clears the active organization when it
        // refuses a former member.
        const membership = await auth.organization
          .getActiveMemberRole({ query: { organizationId }, fetchOptions })
          .catch(() => {
            throw error;
          });
        if (membership.error) throw error;
        const activated = await auth.organization.setActive({
          organizationId,
          fetchOptions,
        });
        if (activated.error) throw activated.error;
      }
    },
    onMutate: () => router.state.location.href,
    onSuccess: async (_, invitation, invitationHref) => {
      // Before the session, which would otherwise name an organization that the
      // switcher does not know yet. Canceled first, because an initial load still
      // under way would be joined rather than repeated. Only this user's, because
      // the guard of someone who signed in since can be waiting for theirs.
      const { queryKey } = organizationsQueryOptions(userId);
      await queryClient.cancelQueries({ queryKey });
      // Shown before the refetch below, which can fail.
      queryClient.setQueryData(
        queryKey,
        (organizations) =>
          organizations && [
            ...organizations.filter(
              ({ id }) => id !== invitation.organizationId,
            ),
            {
              id: invitation.organizationId,
              name: invitation.organizationName,
              slug: invitation.organizationSlug,
            },
          ],
      );
      await queryClient.invalidateQueries({ queryKey });
      try {
        if (isCurrentUser(queryClient, userId)) {
          await revalidateSession(queryClient, router);
        }
        // Whether the user has not moved on. Navigations replace the page, so
        // that Back does not lead to a used invitation.
        const isViewingInvitation = router.state.matches.some(
          ({ params }) =>
            "invitationId" in params && params.invitationId === invitation.id,
        );
        const destination = returnTo ?? "/settings/members";

        const session = getCachedSession(queryClient);
        if (session === null) {
          // Signed out, maybe long before the answer. The guard leads back to the
          // used invitation, so replace that link, but no other.
          const { pathname, search } = router.state.location;
          if (
            isViewingInvitation ||
            (pathname === "/login" && search.returnTo === invitationHref)
          ) {
            await router.navigate({
              to: "/login",
              search: { returnTo: destination },
              replace: true,
            });
          }
          return;
        }
        // Another tab can sign in as someone else in the meantime. Without an
        // answer go on: the next guard asks again, while a retry here would find
        // a used invitation.
        if (session && session.user.id !== userId) return;
        if (isViewingInvitation) {
          await router.navigate({ href: destination, replace: true });
        }
      } finally {
        // Once no page shows it, or going back would offer it again
        queryClient.removeQueries({
          queryKey: invitationQueryOptions(invitation.id, userId).queryKey,
        });
        await removeReceivedInvitation(queryClient, userId, invitation.id);
      }
    },
    // The user may have joined all the same.
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: organizationsQueryKey });
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
      return queryClient.invalidateQueries({ queryKey: invitationQueryKey });
    },
  });
}

const rejectMutationKey = (userId: string | undefined, invitationId: string) =>
  ["invitation", "reject", { userId, invitationId }] as const;

/** Also for a rejection started before the page was left and opened again. */
export function useIsRejectingInvitation(
  userId: string | undefined,
  invitationId: string,
): boolean {
  return (
    useIsMutating({ mutationKey: rejectMutationKey(userId, invitationId) }) > 0
  );
}

export function useRejectInvitation(
  userId: string | undefined,
  invitationId: string,
) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: rejectMutationKey(userId, invitationId),
    // The page names the organization from the variables once the data is gone
    mutationFn: async (_: InvitationSummary) => {
      const { error } = await auth.organization.rejectInvitation({
        invitationId,
        fetchOptions: { headers: forUser(userId) },
      });
      if (error) throw error;
    },
    // Not only refetched, or going back meanwhile would offer it again
    onSuccess: async () => {
      await removeReceivedInvitation(queryClient, userId, invitationId);
      return queryClient.resetQueries({
        queryKey: invitationQueryOptions(invitationId, userId).queryKey,
      });
    },
    onError: () =>
      queryClient.invalidateQueries({ queryKey: invitationQueryKey }),
  });
}
