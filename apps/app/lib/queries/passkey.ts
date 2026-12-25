/**
 * @file The user's passkeys via TanStack Query. Keyed by user, because the cache
 * can outlive a session that another tab has replaced.
 */

import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { auth } from "../auth";
import { retryUnlessDenied } from "../errors";
import { forUser } from "../for-user";

function passkeysQueryOptions(userId: string) {
  return queryOptions({
    queryKey: ["auth", "passkeys", userId] as const,
    queryFn: async () => {
      const response = await auth.passkey.listUserPasskeys({
        fetchOptions: { headers: forUser(userId) },
      });
      if (response.error) throw response.error;
      return response.data;
    },
    retry: retryUnlessDenied,
  });
}

export function usePasskeysQuery(userId: string) {
  return useQuery(passkeysQueryOptions(userId));
}

export function useAddPasskey(userId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (name: string | undefined) => {
      const { error } = await auth.passkey.addPasskey({
        name,
        fetchOptions: { headers: forUser(userId) },
      });
      if (error) throw error;
    },
    onSettled: () =>
      queryClient.invalidateQueries(passkeysQueryOptions(userId)),
  });
}

/**
 * From `useAddPasskey()`: the user signed in too long ago. Better Auth allows
 * adding a passkey for a day after sign-in, so that a session left open cannot be
 * turned into lasting access.
 */
export function isSessionNotFreshError(error: unknown): boolean {
  return (
    error instanceof Object &&
    "code" in error &&
    error.code === "SESSION_NOT_FRESH"
  );
}

export function useDeletePasskey(userId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id }: { id: string }) => {
      const { error } = await auth.passkey.deletePasskey({
        id,
        fetchOptions: { headers: forUser(userId) },
      });
      if (error) throw error;
    },
    // Not only refetched: that can fail, and the list would still show it
    onSuccess: (_, { id }) =>
      queryClient.setQueryData(
        passkeysQueryOptions(userId).queryKey,
        (passkeys) => passkeys?.filter((passkey) => passkey.id !== id),
      ),
    // Also after a refusal, which can mean that another tab removed it
    onSettled: () =>
      queryClient.invalidateQueries(passkeysQueryOptions(userId)),
  });
}
