/**
 * @file The organization the user opened last, for the pages whose URL names none:
 * `/` opens it, and the sidebar of the personal settings shows it.
 *
 * `sessionStorage` keeps apart two tabs that have opened one each, also after a
 * reload. `localStorage` answers in any other tab. Not the session's active organization, which all tabs share: their
 * writes would race, and a refused one clears it.
 */

import { type Organization, sortOrganizations } from "./organization-names";

const getKey = (userId: string) => `last-organization:${userId}`;

// Functions, because reading the property already throws while storage is blocked
const storages = [() => sessionStorage, () => localStorage];

/** Stores the ID, because the slug can change. */
export function rememberOrganization(userId: string, organizationId: string) {
  for (const getStorage of storages) {
    try {
      getStorage().setItem(getKey(userId), organizationId);
    } catch {
      // Blocked or full. The fallback is good enough
    }
  }
}

/** The first by name if the user no longer belongs to it, or has not opened any here. */
export function findLastOrganization<T extends Organization>(
  userId: string,
  organizations: readonly T[],
): T | undefined {
  for (const getStorage of storages) {
    try {
      const id = getStorage().getItem(getKey(userId));
      const organization = organizations.find((o) => o.id === id);
      if (organization) return organization;
    } catch {
      // Blocked
    }
  }
  return sortOrganizations(organizations)[0];
}
