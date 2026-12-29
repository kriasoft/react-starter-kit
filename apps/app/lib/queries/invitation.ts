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
  addOrganization,
  membersQueryKey,
  organizationsQueryKey,
  organizationsQueryOptions,
} from "./organization";
import { getCachedSession, sessionQueryKey, type TenantScope } from "./session";

export const pendingInvitationsQueryKey = ["invitation", "pending"] as const;
const receivedInvitationsQueryKey = ["invitation", "received"] as const;
const invitationQueryKey = ["invitation", "detail"] as const;

/**
 * Pending invitations of the organization in scope, and whether the user may
 * manage them. For a member who may not, the list is empty.
 */
function pendingInvitationsQueryOptions({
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
export function useReceivedInvitationsQuery(userId: string | undefined) {
  return useQuery({
    queryKey: [...receivedInvitationsQueryKey, userId] as const,
    queryFn: userId
      ? () =>
          trpcClient.invitation.listReceived.query(undefined, {
            context: { userId },
          })
      : skipToken,
    select: (invitations) =>
      invitations.map((invitation) => ({
        id: invitation.id,
        organization: {
          id: invitation.organizationId,
          name: invitation.organizationName,
          slug: invitation.organizationSlug,
        },
      })),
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
 * Drops an answered invitation right away, or the lists would offer it until refetched.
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
  ["invitation", "accept", userId ?? null] as const;

/**
 * Whether an acceptance is under way, up to the arrival on the next page. Also for
 * one started before the page was left and opened again.
 */
export function useIsAcceptingInvitation(userId: string | undefined): boolean {
  return useIsMutating({ mutationKey: acceptMutationKey(userId) }) > 0;
}

/**
 * Joins the organization, and opens its Members page.
 *
 * An acceptance that reports a failure can have worked, because a response can get
 * lost. So look up the membership: if there is one, the invitation is used up, and
 * a retry could only fail.
 */
export function useAcceptInvitation(userId: string | undefined) {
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
        const membership = await auth.organization
          .getActiveMemberRole({ query: { organizationId }, fetchOptions })
          .catch(() => {
            throw error;
          });
        if (membership.error) throw error;
      }
    },
    onSuccess: async (_, invitation) => {
      // Only this user's list, because the guard of someone who signed in since can
      // be waiting for theirs
      const { queryKey } = organizationsQueryOptions(userId);
      await addOrganization(queryClient, userId, {
        id: invitation.organizationId,
        name: invitation.organizationName,
        slug: invitation.organizationSlug,
      });
      await queryClient.invalidateQueries({ queryKey });
      // The slug can have changed since the invitation was loaded
      const { slug = invitation.organizationSlug } =
        queryClient
          .getQueryData(queryKey)
          ?.find(({ id }) => id === invitation.organizationId) ?? {};
      const destination = router.buildLocation({
        to: "/$organizationSlug/settings/members",
        params: { organizationSlug: slug },
      }).href;

      try {
        // Whether the user has not moved on: the location is where they are going
        // while the next page loads. Navigations replace the page, so that Back does
        // not lead to a used invitation.
        const { pathname, search } = router.state.location;
        // Only the start, because the link can have a slash, a query or a hash after it
        const { pathname: invitationPath } = router.buildLocation({
          to: "/invite/$invitationId",
          params: { invitationId: invitation.id },
        });
        const isViewingInvitation = pathname.startsWith(invitationPath);
        const session = getCachedSession(queryClient);
        if (session === null) {
          // Signed out before the answer. The guard leads back to the used
          // invitation, so replace that link, but no other.
          if (
            isViewingInvitation ||
            (pathname === "/login" &&
              search.returnTo?.startsWith(invitationPath))
          ) {
            await router.navigate({
              to: "/login",
              search: { returnTo: destination },
              replace: true,
            });
          }
          return;
        }
        // Another tab can sign in as someone else in the meantime.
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
    // Not only refetched, or its reopened link would offer it again meanwhile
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
