/** @file Deleting the user's own account. See docs/adr/0025-account-deletion.md. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { auth } from "../auth";
import { retryUnlessDenied } from "../errors";
import { forUser } from "../for-user";
import { trpcClient } from "../trpc";
import { useInvalidateOrganizationAccess } from "./organization";
import { sessionQueryKey } from "./session";

const deletionPreviewQueryKey = ["account", "deletionPreview"] as const;

/** Organizations that go with the account, or keep it from being deleted. */
export function useDeletionPreviewQuery(
  userId: string,
  { enabled }: { enabled: boolean },
) {
  return useQuery({
    queryKey: [...deletionPreviewQueryKey, userId] as const,
    queryFn: () =>
      trpcClient.account.deletionPreview.query(undefined, {
        context: { userId },
      }),
    enabled,
    staleTime: 0, // Others can join or leave at any time
    gcTime: 0, // Never show an outdated list while the new one loads
    retry: retryUnlessDenied,
  });
}

/**
 * Deletes the account, then drops all state like `useSignOut()`. The variable is the
 * IDs of the organizations that the user was told would be deleted too: the API
 * refuses to delete any other.
 *
 * If only the answer got lost, the session is gone, and its refetch leads to the
 * login page.
 */
export function useDeleteAccount(userId: string) {
  const queryClient = useQueryClient();
  const invalidateAccess = useInvalidateOrganizationAccess();

  return useMutation({
    mutationFn: async (organizationIds: string[]) => {
      const { error } = await auth.deleteUser({
        fetchOptions: {
          headers: {
            ...forUser(userId),
            "X-Delete-Organizations": organizationIds.join(),
          },
        },
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.setQueryData(sessionQueryKey, null);
      window.location.href = "/login";
    },
    onError: () => {
      invalidateAccess();
      void queryClient.invalidateQueries({ queryKey: deletionPreviewQueryKey });
    },
  });
}

/** Better Auth's code for a sign-in that is too long ago to delete the account. */
export function isSignInTooOldError(error: unknown): boolean {
  return (
    error instanceof Object &&
    "code" in error &&
    error.code === "SESSION_EXPIRED"
  );
}
