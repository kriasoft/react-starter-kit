/**
 * @file Turning a category of email off and on. The token from the link in an email
 * says which address and category, not the session: no account is needed.
 */

import { msg } from "@lingui/core/macro";
import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";

import { getErrorStatus } from "../errors";
import { UiError } from "../i18n";
import { trpcClient } from "../trpc";

export type EmailSuppression = Awaited<
  ReturnType<typeof trpcClient.emailSuppression.get.query>
>;

/** `null` for a token that the API refuses, which no retry changes. */
const getEmailSuppression = (token: string) =>
  trpcClient.emailSuppression.get.query({ token }).catch((error: unknown) => {
    if (getErrorStatus(error) === 400) return null;
    throw error;
  });

export function emailSuppressionQueryOptions(token: string) {
  return queryOptions({
    queryKey: ["emailSuppression", { token }] as const,
    queryFn: () => getEmailSuppression(token),
    // Fail at once, also when offline: the page has its own "Try again"
    networkMode: "always",
    retry: false,
    // Once loaded, only a change made on the page updates it, so the page can tell
    // what it saved. A page left open is harmless: its button still does what it says.
    staleTime: Infinity,
    refetchOnReconnect: true, // Only while there is no data, unlike "always"
  });
}

/** Its errors are for the user, each a `UiError`. */
export function useSetEmailSuppressed(token: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (isSuppressed: boolean) => {
      try {
        return await trpcClient.emailSuppression.set.mutate({
          token,
          isSuppressed,
        });
      } catch (error) {
        // The choice may have been saved, and only the response lost. Checked here,
        // so that the change stays pending until the answer is known.
        const status = await getEmailSuppression(token).catch((cause) => {
          throw new UiError(
            msg`We could not confirm your choice. Check your connection and try again.`,
            { cause },
          );
        });
        if (status && status.isSuppressed !== isSuppressed) {
          throw new UiError(msg`Could not save your choice. Try again.`, {
            cause: error,
          });
        }
        return status;
      }
    },
    onSuccess: (status) => {
      const { queryKey } = emailSuppressionQueryOptions(token);
      queryClient.setQueryData(queryKey, status);
    },
  });
}
