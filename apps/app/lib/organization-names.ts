/** @file How organizations are named in the UI. */

/** An organization the user belongs to, or is invited to. */
export interface Organization {
  id: string;
  name: string;
  /** Identifies it in URLs. */
  slug: string;
}

/**
 * As HTML shows it, where any run of whitespace is one space. An accented letter
 * looks the same as one character or two. Straight and curly quotes look alike too:
 * onboarding suggests a name with a curly one, which few keyboards have, and phones
 * can turn straight ones into curly ones.
 */
const asShown = (name: string) =>
  name
    .normalize()
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"');

const normalize = (name: string) => asShown(name).toLowerCase();

/**
 * Whether the user typed the name as they see it. Never for an empty input, which
 * would match a stored name of only spaces.
 */
export const matchesName = (typed: string, name: string) =>
  asShown(typed) !== "" && asShown(typed) === asShown(name);

/** The slug when the name alone is ambiguous, because names are not unique. */
export function getDistinguishingSlug(
  organization: Organization,
  organizations: readonly Organization[],
): string | undefined {
  const name = normalize(organization.name);
  const ambiguous = organizations.some(
    (other) => other.id !== organization.id && normalize(other.name) === name,
  );
  return ambiguous ? organization.slug : undefined;
}

/** Name for running text. Use it wherever an organization is named. */
export function getOrganizationLabel(
  organization: Organization,
  organizations: readonly Organization[],
): string {
  const slug = getDistinguishingSlug(organization, organizations);
  return slug ? `${organization.name} (${slug})` : organization.name;
}

export function hasOrganizationNamed(
  name: string,
  organizations: readonly Organization[],
): boolean {
  return organizations.some(
    (organization) => normalize(organization.name) === normalize(name),
  );
}

export function sortOrganizations<T extends Organization>(
  organizations: readonly T[],
): T[] {
  return organizations.toSorted(
    (a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug),
  );
}
