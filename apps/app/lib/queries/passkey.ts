/**
 * @file The user's passkeys via TanStack Query. Keyed by user, because the cache
 * can outlive a session that another tab has replaced.
 */

import { msg } from "@lingui/core/macro";
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { auth } from "../auth";
import { isDeniedError, retryUnlessDenied } from "../errors";
import { forUser } from "../for-user";
import { UiError } from "../i18n";

/**
 * Cached in place of the rows when access is denied. As data rather than an
 * error, it survives a later failure, so the rows stay hidden.
 */
export const accessDenied = "access-denied" as const;

function passkeysQueryOptions(userId: string) {
  return queryOptions({
    queryKey: ["auth", "passkeys", userId] as const,
    queryFn: async () => {
      const response = await auth.passkey.listUserPasskeys({
        fetchOptions: { headers: forUser(userId) },
      });
      if (response.error) {
        if (isDeniedError(response.error)) return accessDenied;
        throw response.error;
      }
      return response.data;
    },
    // Access can change at any time, and a denial cached as fresh data would hide
    // the list on the next visit. Tenant reads use the same rule.
    staleTime: 0,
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
      // Better Auth would answer with `UNKNOWN_ERROR`, its code for other failures too
      if (!window.PublicKeyCredential) {
        throw new UiError(msg`Your browser doesn’t support passkeys.`);
      }
      const fetchOptions = { headers: forUser(userId) };
      // The browser prompt starts before the server can refuse another user, so
      // check first. A switch during the prompt can still leave a credential.
      const check = await auth.passkey.listUserPasskeys({ fetchOptions });
      if (check.error) {
        if (isDeniedError(check.error)) {
          queryClient.setQueryData(
            passkeysQueryOptions(userId).queryKey,
            accessDenied,
          );
        }
        throw check.error;
      }

      // The check fetched the list, so it fills the cache even after a failed load
      queryClient.setQueryData(
        passkeysQueryOptions(userId).queryKey,
        check.data,
      );

      const { data, error } = await auth.passkey.addPasskey({
        context: name, // Not `name`, see the passkey plugin in apps/api/lib/auth.ts
        fetchOptions,
      });
      if (error) throw error;
      return data;
    },
    // The new passkey is in the response, so it shows even if the refresh fails
    onSuccess: (added) =>
      queryClient.setQueryData(
        passkeysQueryOptions(userId).queryKey,
        (passkeys) =>
          Array.isArray(passkeys)
            ? [...passkeys.filter((passkey) => passkey.id !== added.id), added]
            : passkeys,
      ),
    // Not awaited: the caller's focus must not wait for the refetch. A denial is
    // already cached, so refetching would repeat the refusal.
    onSettled: (_data, error) => {
      if (!isDeniedError(error)) {
        void queryClient.invalidateQueries(passkeysQueryOptions(userId));
      }
    },
  });
}

/**
 * From `useAddPasskey()`: the sign-in is older than `session.freshAge`. Adding a
 * passkey needs a fresh sign-in, so a session left open cannot gain lasting access.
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
    // Written into the cache, because a refetch can fail and then keep the row
    onSuccess: (_, { id }) =>
      queryClient.setQueryData(
        passkeysQueryOptions(userId).queryKey,
        (passkeys) =>
          Array.isArray(passkeys)
            ? passkeys.filter((passkey) => passkey.id !== id)
            : passkeys,
      ),
    // Also after a refusal, which can mean that another tab removed it. Not
    // awaited, so that the caller can move focus at once.
    onSettled: () => {
      void queryClient.invalidateQueries(passkeysQueryOptions(userId));
    },
  });
}
