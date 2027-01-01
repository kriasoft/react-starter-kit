/** @file Apps that connect through MCP, such as AI assistants. See docs/adr/0031-mcp-server.md. */

import { msg } from "@lingui/core/macro";
import {
  queryOptions,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { auth } from "../auth";
import { getErrorStatus, retryUnlessDenied } from "../errors";
import { forUser } from "../for-user";
import { UiError } from "../i18n";
import { trpcClient } from "../trpc";
import { useInvalidateOrganizationAccess } from "./organization";
import { useSignOut } from "./session";

/** Where the API sends the browser to ask again. As in its `mcp/oauth.ts`. */
const CONSENT_PATH = "/api/oauth/consent";

const mcpConnectionsQueryOptions = (userId: string) =>
  queryOptions({
    queryKey: ["mcp", "connections", userId] as const,
    queryFn: () =>
      trpcClient.mcp.listConnections.query(undefined, { context: { userId } }),
    staleTime: 0, // Connecting happens on another page, often in another tab
    retry: retryUnlessDenied,
  });

export const useMcpConnectionsQuery = (userId: string) =>
  useQuery(mcpConnectionsQueryOptions(userId));

/** Ends one approval. The app can have others, for other organizations. */
export function useDisconnectMcpConnection(userId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) =>
      trpcClient.mcp.disconnect.mutate({ id }, { context: { userId } }),
    // Written into the cache, because a refetch can fail and then keep the row
    onSuccess: (_, id) =>
      queryClient.setQueryData(
        mcpConnectionsQueryOptions(userId).queryKey,
        (connections) =>
          connections?.filter((connection) => connection.id !== id),
      ),
    // Not awaited, so that the caller can move focus at once
    onSettled: () => {
      void queryClient.invalidateQueries(mcpConnectionsQueryOptions(userId));
    },
  });
}

/** The name an app was registered with. */
export function useOAuthClientQuery(
  clientId: string | null,
  userId: string | undefined,
) {
  return useQuery({
    queryKey: ["mcp", "client", { userId, clientId }] as const,
    queryFn:
      clientId && userId
        ? async () => {
            const { data, error } = await auth.$fetch<{
              client_name?: string;
            }>("/oauth2/public-client", {
              query: { client_id: clientId },
              headers: forUser(userId),
            });
            if (error) throw error;
            return { name: data.client_name };
          }
        : skipToken,
    // A 404 is an answer too: there is no such client, or MCP is off
    retry: (failureCount, error) =>
      getErrorStatus(error) !== 404 && retryUnlessDenied(failureCount, error),
  });
}

/**
 * Approves an app for one organization, or denies it, and goes back to it.
 * `request` is the signed query that the API passed to the page, unchanged.
 */
export function useAnswerConsent(userId: string | undefined, request: string) {
  const signOut = useSignOut();
  const invalidateAccess = useInvalidateOrganizationAccess();

  return useMutation({
    mutationFn: async (
      answer: { accept: true; organizationId: string } | { accept: false },
    ) => {
      // Not with `auth.$fetch`, which follows the redirect by itself, also when the
      // user has to sign out first
      const response = await fetch("/api/auth/oauth2/consent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...forUser(userId),
          ...(answer.accept && { "X-Organization-Id": answer.organizationId }),
        },
        body: JSON.stringify({ accept: answer.accept, oauth_query: request }),
      });
      if (!response.ok) {
        const body: { code?: string; message?: string } = await response
          .json()
          .catch(() => ({}));
        throw Object.assign(new Error(body.message), {
          status: response.status,
          code: body.code,
        });
      }
      const data: { url: string } = await response.json();

      const url = new URL(data.url, window.location.origin);
      if (
        url.origin === window.location.origin &&
        url.pathname === CONSENT_PATH
      ) {
        // The app wants a new login first. The query is signed anew.
        const query = encodeURIComponent(url.search.slice(1));
        await signOut.mutateAsync({
          returnTo: `/oauth/consent?request=${query}`,
        });
        return;
      }
      // A `javascript:` one would run here. `auth.$fetch` checks this too.
      if (!["http:", "https:"].includes(url.protocol)) {
        throw new UiError(
          msg`This app has an address that is not safe to open.`,
        );
      }
      window.location.assign(url.href);
    },
    // Can mean that the user has left the organization, or another tab signed in
    onError: invalidateAccess,
  });
}
