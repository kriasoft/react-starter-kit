/**
 * @file Changes to who belongs to an organization: a member's role, removing a
 * member, and leaving. Better Auth's organization plugin enforces who may make
 * them, see `apps/app/components/organization/member-list.tsx` for what the page offers.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import { auth } from "../auth";
import { forUser } from "../for-user";
import { useInvalidateMembership } from "./invitation";
import {
  activateOrganizationMutationKey,
  membersQueryKey,
  organizationsQueryKey,
  organizationsQueryOptions,
} from "./organization";
import {
  isCurrentUser,
  revalidateSession,
  sessionQueryKey,
  type TenantScope,
} from "./session";

export function useUpdateMemberRole({ userId, organizationId }: TenantScope) {
  return useMutation({
    mutationFn: async ({
      memberId,
      role,
    }: {
      memberId: string;
      role: string;
    }) => {
      const { error } = await auth.organization.updateMemberRole({
        memberId,
        role,
        organizationId,
        fetchOptions: { headers: forUser(userId) },
      });
      if (error) throw error;
    },
    // Also the invitations, which a changed role can show or hide
    onSettled: useInvalidateMembership(),
  });
}

export function useRemoveMember({ userId, organizationId }: TenantScope) {
  return useMutation({
    mutationFn: async ({ memberId }: { memberId: string }) => {
      const { error } = await auth.organization.removeMember({
        memberIdOrEmail: memberId,
        organizationId,
        fetchOptions: { headers: forUser(userId) },
      });
      if (error) throw error;
    },
    // Also invitations: removal cancels the member's own
    onSettled: useInvalidateMembership(),
  });
}

/**
 * Leaves an organization. The list is updated before the session is revalidated,
 * so the `(app)` guard sends the user to onboarding with the organizations they
 * still belong to.
 */
export function useLeaveOrganization(userId: string | undefined) {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationKey: activateOrganizationMutationKey(userId),
    mutationFn: async (organizationId: string) => {
      const { error } = await auth.organization.leave({
        organizationId,
        fetchOptions: { headers: forUser(userId) },
      });
      if (error) throw error;
    },
    onSuccess: async (_, organizationId) => {
      const { queryKey } = organizationsQueryOptions(userId);
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, (organizations) =>
        organizations?.filter(({ id }) => id !== organizationId),
      );
      await queryClient.invalidateQueries({ queryKey });
      if (isCurrentUser(queryClient, userId)) {
        await revalidateSession(queryClient, router);
      }
    },
    // A failed answer can hide a leave that worked, so refetch and let the guards react
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: organizationsQueryKey });
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
      void queryClient.invalidateQueries({ queryKey: membersQueryKey });
    },
  });
}
