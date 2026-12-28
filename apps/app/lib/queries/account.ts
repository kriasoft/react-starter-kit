/** @file Deleting the user's own account. See docs/adr/0025-account-deletion.md. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { auth } from "../auth";
import { forUser } from "../for-user";
import { trpcClient } from "../trpc";
import { useInvalidateOrganizationAccess } from "./organization";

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
    // Fail at once, also when offline: the dialog has its own "Retry"
    networkMode: "always",
    retry: false,
  });
}

/**
 * Deletes the account, then leaves for the login page. Takes the IDs of the
 * organizations that the user was told would go too: the API refuses if there are
 * others by now.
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
            "X-Confirmed-Organizations": organizationIds.join(),
          },
        },
      });
      if (error) throw error;
    },
    // Drops all state. The cached session stays until then, or the guards would open
    // the login page first. Back must not lead to a page of the account.
    onSuccess: () => {
      window.location.replace("/login?deleted=true");
    },
    // Not `onError`, which would replace the default one that logs the failure
    onSettled: (_, error) => {
      if (!error) return;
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
