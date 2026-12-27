/**
 * @file Changes to who belongs to an organization: a member's role, removing a
 * member, and leaving. Better Auth's organization plugin enforces who may make
 * them, see `apps/app/components/organization/member-list.tsx` for what the page offers.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import { auth } from "../auth";
import { forUser } from "../for-user";
import {
  pendingInvitationsQueryKey,
  useInvalidateMembership,
} from "./invitation";
import {
  membersQueryKey,
  exitOrganization,
  useInvalidateOrganizationAccess,
} from "./organization";
import type { TenantScope } from "./session";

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
    // Also invitations: removal cancels those sent to the member, and makes the ones they sent unusable
    onSettled: useInvalidateMembership(),
  });
}

/** Leaves the organization in scope, and its pages for `/`. */
export function useLeaveOrganization({ userId, organizationId }: TenantScope) {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationFn: async () => {
      const { error } = await auth.organization.leave({
        organizationId,
        fetchOptions: { headers: forUser(userId) },
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      // Dropped, not refetched: a later rejoin must not show this roster or its invitations
      const scope = { userId, organizationId };
      queryClient.removeQueries({ queryKey: [...membersQueryKey, scope] });
      queryClient.removeQueries({
        queryKey: [...pendingInvitationsQueryKey, scope],
      });
      await exitOrganization(queryClient, router, scope);
    },
    // A failed answer can hide a leave that worked, which a refetch finds out
    onError: useInvalidateOrganizationAccess(),
  });
}
