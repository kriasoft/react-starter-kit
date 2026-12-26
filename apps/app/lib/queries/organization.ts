/**
 * @file Organizations and their members via TanStack Query.
 *
 * Backed by Better Auth's organization plugin rather than a tRPC procedure:
 * the plugin already enforces membership, roles, and pagination server-side,
 * so a wrapper would only duplicate that boundary.
 */

import { STRIPE_ERROR_CODES } from "@better-auth/stripe/client";
import {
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
  compareOrganizations,
  getOrganizationLabel,
  type OrganizationSummary,
} from "../organization-names";
import {
  isCurrentUser,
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
    // Oldest first, so a row keeps its place when another one changes. Equal
    // timestamps have no tie-breaker, so their order is not fixed.
    query: {
      organizationId,
      limit: MEMBERS_PAGE_SIZE,
      sortBy: "createdAt",
      sortDirection: "asc",
    },
    fetchOptions: { headers: forUser(userId) },
  });
  if (response.error) throw response.error;
  return response.data;
}

export type Member = Awaited<ReturnType<typeof listMembers>>["members"][number];

/** Members of the organization in scope. */
export function useMembersQuery({ userId, organizationId }: TenantScope) {
  return useQuery({
    queryKey: [...membersQueryKey, { userId, organizationId }] as const,
    queryFn: () => listMembers(userId, organizationId),
    staleTime: 0, // The user can lose access at any time
    retry: retryUnlessDenied,
  });
}

/** The user's role, however long the roster is, or null without access. */
async function getOwnRole({ userId, organizationId }: TenantScope) {
  const { data, error } = await auth.organization.getActiveMemberRole({
    query: { organizationId },
    fetchOptions: { headers: forUser(userId) },
  });
  // Not any 403, which a firewall can send too: a deletion would count as done
  if (
    error?.code ===
    ORGANIZATION_ERROR_CODES.YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION.code
  ) {
    return null;
  }
  if (error) throw error;
  return data.role;
}

/**
 * The user's role in the organization in scope, or null without access. As data
 * rather than an error, a denial replaces the old role and survives a later
 * failure.
 */
export function useOwnRoleQuery({ userId, organizationId }: TenantScope) {
  return useQuery({
    // Under `membersQueryKey`, because whatever changes the members can change it
    queryKey: [
      ...membersQueryKey,
      "own-role",
      { userId, organizationId },
    ] as const,
    queryFn: () => getOwnRole({ userId, organizationId }),
    staleTime: 0, // An owner can change it at any time
    retry: retryUnlessDenied,
  });
}

/**
 * For `onSettled` or `onError`. A failure can hide a change that worked, or mean
 * that the session has ended or the user's role has changed. Not awaited: the
 * guards and the page react to the answers.
 */
export function useInvalidateOrganizationAccess() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    void queryClient.invalidateQueries({ queryKey: organizationsQueryKey });
    void queryClient.invalidateQueries({ queryKey: membersQueryKey });
  };
}

/** Renames the organization in scope. Trim the name: the API refuses spaces around it. */
export function useRenameOrganization({ userId, organizationId }: TenantScope) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (name: string) => {
      const { error } = await auth.organization.update({
        organizationId,
        data: { name },
        fetchOptions: { headers: forUser(userId) },
      });
      if (error) throw error;
    },
    // Written, because a refetch can fail and then show the old name
    onSuccess: async (_, name) => {
      const { queryKey } = organizationsQueryOptions(userId);
      // A read already on its way may predate the new name
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, (organizations) =>
        organizations?.map((organization) =>
          organization.id === organizationId
            ? { ...organization, name }
            : organization,
        ),
      );
    },
    onSettled: useInvalidateOrganizationAccess(),
  });
}

/**
 * Shared by every mutation that changes the active organization. Keyed by user,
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
        // A failed or paused refetch leaves the old session, which may be out of date.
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
 * organizations, names are not, and users never type one. The readable part is
 * a hint; the random suffix makes it unique, and gives a name with no ASCII
 * letters a slug. Without the suffix, two organizations named "Acme" collide.
 *
 * Before showing a slug, such as in a URL, let the user edit it.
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

/**
 * Deletes an organization, then opens the dashboard of another one, or onboarding
 * if there is none. Not if the user has left the page in the meantime.
 *
 * A deletion that reports a failure can have worked, because a response can get
 * lost, and a retry is then refused. So the membership decides: a user who is no
 * longer in the organization can do nothing more there, and moves on.
 */
export function useDeleteOrganization(
  userId: string,
  onRedirected: () => void,
) {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationKey: activateOrganizationMutationKey(userId),
    mutationFn: async (organizationId: string) => {
      try {
        const { error } = await auth.organization.delete({
          organizationId,
          fetchOptions: { headers: forUser(userId) },
        });
        if (error) throw error;
      } catch (error) {
        const role = await getOwnRole({ userId, organizationId }).catch(() => {
          throw error;
        });
        if (role !== null) throw error;
      }
    },
    onMutate: () => router.state.location.pathname,
    onSuccess: async (_, organizationId, startPath) => {
      // Before the list changes, or the guard would show onboarding in between
      await activateRemainingOrganization(userId, organizationId);
      const { queryKey } = organizationsQueryOptions(userId);
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, (organizations) =>
        organizations?.filter(({ id }) => id !== organizationId),
      );
      // The guard fetches the session, because the cached one names an organization
      // that the list no longer has.
      if (isCurrentUser(queryClient, userId)) {
        // Or the guard would join a read that predates the activation
        await queryClient.cancelQueries({ queryKey: sessionQueryKey });
        if (router.state.location.pathname === startPath) {
          await router.navigate({ to: "/", replace: true });
          onRedirected();
        } else {
          // A refetch can have led to onboarding, which lets the user out only once
          // the session names the newly active organization
          void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
        }
      }
    },
    onError: useInvalidateOrganizationAccess(),
  });
}

/**
 * Activates the first organization in the switcher, unless another tab has already
 * switched to one. A switch during the deletion can be lost: Better Auth then clears
 * the active organization all the same. A failure is not reported, because
 * onboarding offers the choice.
 */
async function activateRemainingOrganization(
  userId: string,
  deletedId: string,
) {
  try {
    // Not through the query: cached without an active organization, the session
    // would send the user to onboarding before the next one is active.
    const { data: session, error } = await auth.getSession();
    const activeId = session?.session.activeOrganizationId;
    if (error || (activeId && activeId !== deletedId)) return;
    const [next] = (await listOrganizations(userId))
      .filter(({ id }) => id !== deletedId)
      .toSorted(compareOrganizations);
    if (!next) return;
    await auth.organization.setActive({
      organizationId: next.id,
      fetchOptions: { headers: forUser(userId) },
    });
  } catch {
    // The guard asks again, and reports what fails
  }
}

/** Whether a deletion was refused because Stripe has a live subscription. */
export function isLiveSubscriptionError(error: unknown): boolean {
  return (
    error instanceof Object &&
    "code" in error &&
    error.code === STRIPE_ERROR_CODES.ORGANIZATION_HAS_ACTIVE_SUBSCRIPTION.code
  );
}
