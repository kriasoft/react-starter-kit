/**
 * @file Turning off a category of email. For people without an account: the token
 * from the link in an email says which address and category, not the session.
 */

import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";

import { getErrorStatus } from "../errors";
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
    // Fail when offline. The default waits, and "Try again" would seem to do nothing.
    networkMode: "always",
    // The choice can change in another tab, so check it on each return to this one
    staleTime: 0,
  });
}

/** Its errors have a message for the user. */
export function useSetEmailSuppressed(token: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (isSuppressed: boolean) => {
      try {
        return await trpcClient.emailSuppression.set.mutate({
          token,
          isSuppressed,
        });
      } catch {
        // The choice may have been saved, and only the response lost. Checked here,
        // so that the change stays pending until the answer is known.
        const status = await getEmailSuppression(token).catch((cause) => {
          throw new Error("We could not confirm your choice.", { cause });
        });
        if (status && status.isSuppressed !== isSuppressed) {
          throw new Error("Could not save your choice.");
        }
        return status;
      }
    },
    onSuccess: async (status) => {
      const { queryKey } = emailSuppressionQueryOptions(token);
      // A refetch under way could bring the old choice back
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, status);
    },
  });
}
