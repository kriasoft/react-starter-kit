/** @file Which roles a member has, and which the viewer may give. Mirrors the plugin, see `update-member-role`. */

export const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
};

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
