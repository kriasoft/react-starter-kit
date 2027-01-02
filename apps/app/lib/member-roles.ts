/** @file Which roles a member has, and which the viewer may give. Mirrors the plugin, see `update-member-role`. */

import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

const ROLE_LABELS: Record<string, MessageDescriptor> = {
  owner: msg`Owner`,
  admin: msg`Admin`,
  member: msg`Member`,
};

/** A role that the app does not know shows as it is. */
export function getRoleLabel(i18n: I18n, role: string): string {
  const label = ROLE_LABELS[role];
  return label ? i18n.t(label) : role;
}

/** Better Auth stores roles as a comma-separated list, and the plugin reads it so. */
export const hasRole = (role: string | undefined, name: string) =>
  role?.split(",").some((part) => part.trim() === name) ?? false;

export const canManage = (role: string | undefined) =>
  hasRole(role, "owner") || hasRole(role, "admin");

/**
 * Roles the viewer may give a member, or none. Only an owner may change an owner
 * or make one, and the last owner cannot step down.
 */
export function assignableRoles(
  viewerRole: string | undefined,
  role: string,
  mayBeLastOwner: boolean,
): string[] {
  if (!canManage(viewerRole)) return [];
  if (hasRole(viewerRole, "owner")) {
    return hasRole(role, "owner") && mayBeLastOwner
      ? []
      : ["owner", "admin", "member"];
  }
  return hasRole(role, "owner") ? [] : ["admin", "member"];
}
