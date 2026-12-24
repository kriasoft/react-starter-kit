/**
 * @file Organization membership state via TanStack Query.
 *
 * Backed by Better Auth's organization plugin rather than a tRPC procedure:
 * the plugin already enforces membership, roles, and pagination server-side,
 * so a wrapper would only duplicate that boundary.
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
import { ORGANIZATION_ERROR_CODES } from "better-auth/client/plugins";

import { auth } from "../auth";
import { retryUnlessDenied } from "../errors";
import { forUser } from "../for-user";
import {
  getOrganizationLabel,
  type OrganizationSummary,
} from "../organization-names";
import {
  getCachedSession,
  revalidateSession,
  type SessionData,
  sessionQueryKey,
  type TenantScope,
  useSessionQuery,
} from "./session";

export const organizationsQueryKey = ["organization", "list"] as const;
export const membersQueryKey = ["organization", "members"] as const;

// Explicit so an upstream default cannot silently truncate this list.
const MEMBERS_PAGE_SIZE = 100;

async function listOrganizations(
  userId: string | undefined,
): Promise<(OrganizationSummary & { slug: string })[]> {
  const response = await auth.organization.list({
    fetchOptions: { headers: forUser(userId) },
  });
  if (response.error) throw response.error;
  return response.data;
}

/**
 * Organizations the user belongs to. Keyed by user, because an expired session
 * leads to the login page without clearing the cache, and the next user to sign
 * in must not see the previous one's list.
 */
export function organizationsQueryOptions(userId?: string) {
  return queryOptions({
    queryKey: [...organizationsQueryKey, userId ?? null] as const,
    queryFn: userId ? () => listOrganizations(userId) : skipToken,
    // Same as the session, which another tab can point at an organization that
    // this list does not have yet.
    refetchOnWindowFocus: "always",
    retry: retryUnlessDenied,
  });
}

/**
 * The rule for entering the app, and for leaving the onboarding page: the
 * session's active organization is one the user belongs to. The session alone
 * does not prove it, because it can outlive the membership.
 */
export function hasActiveOrganization(
  session: SessionData | null | undefined,
  organizations: readonly OrganizationSummary[] | undefined,
): boolean {
  const activeId = session?.session.activeOrganizationId;
  return organizations?.some(({ id }) => id === activeId) ?? false;
}

export function useOrganizationsQuery(userId?: string) {
  return useQuery(organizationsQueryOptions(userId));
}

/** Active organization in running text, as in "Members of …". */
export function useActiveOrganizationLabel(): string {
  const { data: session } = useSessionQuery();
  const { data: organizations } = useOrganizationsQuery(session?.user.id);
  const active = organizations?.find(
    ({ id }) => id === session?.session.activeOrganizationId,
  );

  return organizations && active
    ? getOrganizationLabel(active, organizations)
    : "your active organization";
}

async function listMembers(userId: string, organizationId: string) {
  const response = await auth.organization.listMembers({
    query: { organizationId, limit: MEMBERS_PAGE_SIZE },
    fetchOptions: { headers: forUser(userId) },
  });
  if (response.error) throw response.error;
  return response.data;
}

/** Members of the organization in scope. */
export function useMembersQuery({ userId, organizationId }: TenantScope) {
  return useQuery({
    queryKey: [...membersQueryKey, { userId, organizationId }] as const,
    queryFn: () => listMembers(userId, organizationId),
    staleTime: 0, // The user can lose access at any time
    retry: retryUnlessDenied,
  });
}

// A mutation outlives an account change, and must not empty the next user's
// session cache then, which would unmount their page. Refetching is harmless.
export function isCurrentUser(
  queryClient: QueryClient,
  userId: string | undefined,
) {
  return (
    userId !== undefined && getCachedSession(queryClient)?.user.id === userId
  );
}

/**
 * Of every mutation that ends with another active organization. Keyed by user,
 * because one left pending must not lock the page of the next user.
 */
export const activateOrganizationMutationKey = (userId: string | undefined) =>
  ["organization", "activate", userId ?? null] as const;

/**
 * Whether the active organization is about to change. Lock what would compete
 * with that, or the last answer wins. Read from the cache, because the mutation
 * goes on after its page is left.
 */
export function useIsActivatingOrganization(
  userId: string | undefined,
): boolean {
  return (
    useIsMutating({ mutationKey: activateOrganizationMutationKey(userId) }) > 0
  );
}

/**
 * Makes an organization active.
 *
 * A failure is reported only after refetching the session, which it can have
 * changed: Better Auth clears the active organization when the user is no longer
 * a member, and a lost response can hide a switch that worked.
 *
 * `userId` is the user on the page, here and in `useCreateOrganization()`. The
 * cached session can already name the next one while the page still shows this one.
 */
export function useSwitchOrganization(userId: string | undefined) {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationKey: activateOrganizationMutationKey(userId),
    mutationFn: async ({ id: organizationId }: OrganizationSummary) => {
      try {
        const { error } = await auth.organization.setActive({
          organizationId,
          fetchOptions: { headers: forUser(userId) },
        });
        if (
          error?.code ===
          ORGANIZATION_ERROR_CODES.USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION.code
        ) {
          // The refetch below can fail, and must not leave it on offer. Before
          // that refetch, because writing the list also marks it as fresh.
          queryClient.setQueryData(
            organizationsQueryOptions(userId).queryKey,
            (organizations) =>
              organizations?.filter(({ id }) => id !== organizationId),
          );
        }
        if (error) throw error;
      } catch (error) {
        // Not `revalidateSession()`: if this refetch fails too, the cached
        // session must stay, or the failure takes the page down.
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: sessionQueryKey }),
          queryClient.invalidateQueries({ queryKey: organizationsQueryKey }),
        ]);
        // A failed or paused refetch leaves the old session, which proves nothing.
        const state = queryClient.getQueryState<SessionData | null>(
          sessionQueryKey,
        );
        if (
          state?.status !== "success" ||
          state.fetchStatus !== "idle" ||
          !state.data ||
          state.data.user.id !== userId ||
          state.data.session.activeOrganizationId !== organizationId
        ) {
          throw error;
        }
        // The session was just refetched. Emptying it for another refetch could
        // only undo the recovery.
        return;
      }
      if (isCurrentUser(queryClient, userId)) {
        await revalidateSession(queryClient, router);
      }
    },
  });
}

/** Creates an organization, which Better Auth also makes the active one. */
export function useCreateOrganization(userId: string | undefined) {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationKey: activateOrganizationMutationKey(userId),
    mutationFn: (input: CreateOrganizationInput) =>
      createOrganization(userId, input),
    // Awaited, or the dialog would close while the page still shows the old
    // organization.
    onSuccess: async (created) => {
      const { queryKey } = organizationsQueryOptions(userId);
      // A read already on its way may predate the creation, and would undo this.
      await queryClient.cancelQueries({ queryKey });
      // Written rather than refetched: a failed refetch would leave the session
      // naming an organization that the list lacks.
      queryClient.setQueryData(
        queryKey,
        (organizations) =>
          // Without a loaded list, one entry would pass for all of them.
          organizations && [
            ...organizations.filter((other) => other.id !== created.id),
            created,
          ],
      );
      if (isCurrentUser(queryClient, userId)) {
        await revalidateSession(queryClient, router);
      }
    },
    // The organization may exist all the same, and even be the active one.
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: organizationsQueryKey });
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    },
  });
}

export interface CreateOrganizationInput {
  name: string;
  /** From `generateOrganizationSlug()`. A retry of the same creation reuses it. */
  slug: string;
}

/**
 * From `useCreateOrganization()`, it means that the slug belongs to an
 * organization the user is not in, so that no retry can succeed with it.
 */
export function isSlugTakenError(error: unknown): boolean {
  return (
    error instanceof Object &&
    "code" in error &&
    error.code === ORGANIZATION_ERROR_CODES.ORGANIZATION_ALREADY_EXISTS.code
  );
}

/**
 * A creation that reports a failure can have worked: Better Auth activates the
 * organization in a separate write, and a response can get lost. So look for the
 * slug, and activate what is there instead of leaving a retry to duplicate it.
 *
 * The lookup bypasses the query, which could join a request sent earlier. If the
 * activation fails, its error is the one to show: the original can be the limit,
 * which rules out a retry.
 */
async function createOrganization(
  userId: string | undefined,
  { name, slug }: CreateOrganizationInput,
) {
  const headers = forUser(userId);
  try {
    const { data, error } = await auth.organization.create({
      name,
      slug,
      fetchOptions: { headers },
    });
    if (error) throw error;
    return data;
  } catch (error) {
    const organizations = await listOrganizations(userId).catch(
      (lookupError) => {
        // A taken slug can be the user's own organization from an earlier attempt.
        // Reported only once the lookup says that it is not.
        throw isSlugTakenError(error) ? lookupError : error;
      },
    );
    const created = organizations.find((o) => o.slug === slug);
    if (!created) throw error;

    const activated = await auth.organization.setActive({
      organizationId: created.id,
      fetchOptions: { headers },
    });
    if (activated.error) throw activated.error;
    return created;
  }
}

/**
 * Better Auth requires a slug and does not derive one. Slugs are unique across
 * every organization, names are not, and the create dialog never asks for a slug
 * – so the readable part is a hint and the random suffix carries uniqueness.
 * Without it the second customer to type "Acme" hits a collision they have no
 * field to resolve, and a name with no ASCII characters produces no slug at all.
 *
 * Before showing a slug, in a URL for example, let the user edit it.
 */
export function generateOrganizationSlug(name: string): string {
  const readable = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);

  // 64 bits: make collisions not happen rather than handle them.
  const unique = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

  return readable ? `${readable}-${unique}` : `org-${unique}`;
}
