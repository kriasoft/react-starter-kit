/**
 * @file Organizations and their members via TanStack Query.
 *
 * Backed by Better Auth's organization plugin rather than a tRPC procedure:
 * the plugin already enforces membership, roles, and pagination server-side,
 * so a wrapper would only duplicate that boundary.
 */

import { STRIPE_ERROR_CODES } from "@better-auth/stripe/client";
import { useLingui } from "@lingui/react/macro";
import {
  type QueryClient,
  queryOptions,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { type AnyRouter, useRouter } from "@tanstack/react-router";
import { ORGANIZATION_ERROR_CODES } from "better-auth/client/plugins";
import { useRef } from "react";

import { auth } from "../auth";
import { getUiMessage } from "../error-messages";
import { retryUnlessDenied } from "../errors";
import { forUser } from "../for-user";
import { translate } from "../i18n";
import { getOrganizationLabel, type Organization } from "../organization-names";
import { getCachedSession, sessionQueryKey, type TenantScope } from "./session";

export const organizationsQueryKey = ["organization", "list"] as const;
export const membersQueryKey = ["organization", "members"] as const;

async function listOrganizations(
  userId: string | undefined,
): Promise<Organization[]> {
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
    // Same as the session: another tab can join or leave one, however fresh this is
    refetchOnWindowFocus: "always",
    retry: retryUnlessDenied,
  });
}

export function useOrganizationsQuery(userId?: string) {
  return useQuery(organizationsQueryOptions(userId));
}

/** The organization in scope. Undefined only for a moment, before its page is gone. */
export function useOrganization({
  userId,
  organizationId,
}: TenantScope): Organization | undefined {
  const { data: organizations } = useOrganizationsQuery(userId);
  return organizations?.find(({ id }) => id === organizationId);
}

/** Name of the organization in scope, for running text, as in "Members of …". */
export function useOrganizationLabel({
  userId,
  organizationId,
}: TenantScope): string {
  const { t } = useLingui();
  const { data: organizations = [] } = useOrganizationsQuery(userId);
  const organization = organizations.find(({ id }) => id === organizationId);
  return organization
    ? getOrganizationLabel(organization, organizations)
    : t({
        message: "this workspace",
        comment:
          "Stands in for the name of a workspace, inside other sentences",
      });
}

/**
 * The API's own answer that the user is not a member. Not any 403: a firewall can
 * send one, and `useDeleteOrganization()` would take it for a deletion that worked.
 */
function isNotMemberError(error: { code?: string } | null): boolean {
  return (
    error?.code ===
    ORGANIZATION_ERROR_CODES.YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION.code
  );
}

async function listMembers(userId: string, organizationId: string) {
  const response = await auth.organization.listMembers({
    // Without a `limit`, the API returns as many as an organization can have
    // (`MAX_MEMBERS` in `apps/api/lib/plans.ts`).
    // Oldest first, so a row keeps its place when another one changes. Equal
    // timestamps have no tie-breaker, so their order is not fixed.
    query: {
      organizationId,
      sortBy: "createdAt",
      sortDirection: "asc",
    },
    fetchOptions: { headers: forUser(userId) },
  });
  if (isNotMemberError(response.error)) return null;
  if (response.error) throw response.error;
  return response.data;
}

export type Member = NonNullable<
  Awaited<ReturnType<typeof listMembers>>
>["members"][number];

/**
 * Members of the organization in scope, or null without access. As data rather
 * than an error, a denial replaces the cached roster, so that a later failure
 * cannot bring it back.
 */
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
  if (isNotMemberError(error)) return null;
  if (error) throw error;
  return data.role;
}

/**
 * The user's role in the organization in scope, or null without access, as data
 * for the same reason as in `useMembersQuery()`.
 */
export function useOwnRoleQuery({ userId, organizationId }: TenantScope) {
  return useQuery({
    // Under the key of the members, because whatever changes them can change it
    queryKey: [
      ...membersQueryKey,
      { userId, organizationId },
      "own-role",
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

/**
 * Changes the name or the slug of the organization in scope. Trim the name: the API
 * refuses spaces around it. With a new slug, `OrganizationGate` replaces the URL.
 */
export function useUpdateOrganization({ userId, organizationId }: TenantScope) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (data: { name: string } | { slug: string }) => {
      const { error } = await auth.organization.update({
        organizationId,
        data,
        fetchOptions: { headers: forUser(userId) },
      });
      if (error) throw error;
    },
    // Written, because a refetch can fail and then show the old value
    onSuccess: async (_, data) => {
      const { queryKey } = organizationsQueryOptions(userId);
      // A read already on its way may predate the change
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, (organizations) =>
        organizations
          ?.map((organization) =>
            organization.id === organizationId
              ? { ...organization, ...data }
              : organization,
          )
          // Another one with this slug was renamed since. The refetch has its new one
          .filter(
            ({ id, slug }) =>
              id === organizationId || !("slug" in data) || slug !== data.slug,
          ),
      );
    },
    onSettled: useInvalidateOrganizationAccess(),
  });
}

/**
 * Takes an organization that the user has left or deleted off the list, and leaves
 * its pages for `/`, which opens another one or onboarding.
 */
export async function exitOrganization(
  queryClient: QueryClient,
  router: AnyRouter,
  { userId, organizationId }: TenantScope,
) {
  const { queryKey } = organizationsQueryOptions(userId);
  // A read already on its way may predate the change, and would undo this
  await queryClient.cancelQueries({ queryKey });
  const remaining = queryClient
    .getQueryData(queryKey)
    ?.filter(({ id }) => id !== organizationId);
  queryClient.setQueryData(queryKey, remaining);
  void queryClient.invalidateQueries({ queryKey });

  // Not if the user has moved on in the meantime, or is someone else by now
  if (getCachedSession(queryClient)?.user.id !== userId) return;
  // By the location, which is where the user is going while the next page loads
  const [, { organizationSlug }] = router.getMatchedRoutes(
    router.state.location.pathname,
  );
  // Not by the slug of the one that is gone: a refetch can have dropped it already
  if (
    organizationSlug &&
    !remaining?.some(({ slug }) => slug === organizationSlug)
  ) {
    // Replaced, so that Back does not lead to a page that is gone
    await router.navigate({ to: "/", replace: true });
  }
}

/**
 * Puts an organization that the user has created or joined on the list. Written
 * before any refetch, because that can fail.
 */
export async function addOrganization(
  queryClient: QueryClient,
  userId: string | undefined,
  added: Organization,
) {
  const { queryKey } = organizationsQueryOptions(userId);
  // A read already on its way may predate the change, and would undo this. An
  // initial load would be joined by the refetch rather than repeated.
  await queryClient.cancelQueries({ queryKey });
  queryClient.setQueryData(
    queryKey,
    (organizations) =>
      // Without a loaded list, one entry would pass for all of them
      organizations && [
        // Another one with this slug was renamed since, and its URL would open it
        ...organizations.filter(
          ({ id, slug }) => id !== added.id && slug !== added.slug,
        ),
        added,
      ],
  );
}

/**
 * Creates an organization and adds it to the list. The caller opens it.
 *
 * `userId` is the user on the page. The cached session can already name the next
 * one while the page still shows this one.
 */
export function useCreateOrganization(userId: string | undefined) {
  const queryClient = useQueryClient();
  const { queryKey } = organizationsQueryOptions(userId);
  // The user's organizations before the first attempt with a slug. If one of them has
  // it, it is taken. Not those at a retry, which can include the one that an attempt
  // created before its answer was lost. Kept only until an answer settles it.
  const previousRef = useRef<{ slug: string; ids: string[] }>(undefined);

  const mutation = useMutation({
    mutationFn: (input: CreateOrganizationInput) => {
      if (previousRef.current?.slug !== input.slug) {
        const organizations = queryClient.getQueryData(queryKey) ?? [];
        previousRef.current = {
          slug: input.slug,
          ids: organizations.map(({ id }) => id),
        };
      }
      return createOrganization(userId, input, previousRef.current.ids);
    },
    // Awaited, because the guard of the new organization's pages reads the list
    onSuccess: async (created) => {
      previousRef.current = undefined;
      await addOrganization(queryClient, userId, created);
      void queryClient.invalidateQueries({ queryKey });
    },
    // The organization may exist all the same. The refusal can also mean that
    // another tab changed the account.
    onError: (error) => {
      // Reported only once a lookup has ruled out an earlier attempt
      if (isSlugTakenError(error)) previousRef.current = undefined;
      void queryClient.invalidateQueries({ queryKey: organizationsQueryKey });
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    },
  });

  return {
    ...mutation,
    /** Also forgets the attempts: the user can have joined one with the slug since. */
    reset() {
      previousRef.current = undefined;
      mutation.reset();
    },
  };
}

/**
 * Deletes the organization in scope, and leaves its pages for `/`. A user who has
 * already left them stays where they are.
 *
 * A deletion that reports a failure can have worked, because a response can get
 * lost, and a retry is then refused. So the membership decides: a user who is no
 * longer in the organization can do nothing more there, and moves on.
 */
export function useDeleteOrganization({ userId, organizationId }: TenantScope) {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationFn: async () => {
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
    onSuccess: () =>
      exitOrganization(queryClient, router, { userId, organizationId }),
    onError: useInvalidateOrganizationAccess(),
  });
}

/** Whether a deletion was refused because Stripe has a live subscription. */
export function isLiveSubscriptionError(error: unknown): boolean {
  return (
    error instanceof Object &&
    "code" in error &&
    error.code === STRIPE_ERROR_CODES.ORGANIZATION_HAS_ACTIVE_SUBSCRIPTION.code
  );
}

export interface CreateOrganizationInput {
  name: string;
  slug: string;
}

/** For creating and updating, which have a code each. */
function isSlugTakenError(error: unknown): boolean {
  return (
    error instanceof Object &&
    "code" in error &&
    (error.code === ORGANIZATION_ERROR_CODES.ORGANIZATION_ALREADY_EXISTS.code ||
      error.code ===
        ORGANIZATION_ERROR_CODES.ORGANIZATION_SLUG_ALREADY_TAKEN.code)
  );
}

/** What to say at the slug field, or `undefined` for an error about something else. */
export function useSlugErrorMessage(
  error: Error | null,
  slug: string | undefined,
): string | undefined {
  const { t, i18n } = useLingui();
  if (isSlugTakenError(error)) {
    return t`“${slug}” is already taken. Try adding a word, such as your city or team.`;
  }
  // The API's own codes, one for each rule that a slug can break
  return error &&
    "code" in error &&
    (error.code === "INVALID_ORGANIZATION_SLUG" ||
      error.code === "RESERVED_ORGANIZATION_SLUG")
    ? translate(i18n, getUiMessage(error))
    : undefined;
}

/**
 * A creation that reports a failure can have worked, because a response can get
 * lost. So look for the slug, and take what is there for the result instead of
 * telling the user that their own organization has taken it.
 *
 * The lookup bypasses the query, which could join a request sent earlier.
 */
async function createOrganization(
  userId: string | undefined,
  { name, slug }: CreateOrganizationInput,
  previousIds: readonly string[],
): Promise<Organization> {
  try {
    const { data, error } = await auth.organization.create({
      name,
      slug,
      // Or it becomes the session's, which would hide a request without an ID
      keepCurrentActiveOrganization: true,
      fetchOptions: { headers: forUser(userId) },
    });
    if (error) throw error;
    return data;
  } catch (error) {
    const organizations = await listOrganizations(userId).catch(
      (lookupError) => {
        // A taken slug can be the result of an earlier attempt. Reported only once
        // the lookup says that it is not.
        throw isSlugTakenError(error) ? lookupError : error;
      },
    );
    const created = organizations.find(
      (o) => o.slug === slug && !previousIds.includes(o.id),
    );
    if (!created) throw error;
    return created;
  }
}
