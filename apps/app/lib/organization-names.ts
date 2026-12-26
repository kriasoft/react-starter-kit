/** @file How organizations are named in the UI. */

export interface OrganizationSummary {
  id: string;
  name: string;
}

/** The API refuses longer names, see `apps/api/lib/organization-hooks.ts`. */
export const MAX_ORGANIZATION_NAME_LENGTH = 100;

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

/** By name. The ID keeps the order of equal ones stable. */
export const compareOrganizations = (
  a: OrganizationSummary,
  b: OrganizationSummary,
) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/**
 * The last 6 characters of the ID when the name alone is ambiguous, because names
 * are not unique.
 */
export function getOrganizationIdSuffix(
  organization: OrganizationSummary,
  organizations: readonly OrganizationSummary[],
): string | undefined {
  const name = normalize(organization.name);
  const ambiguous = organizations.some(
    (other) => other.id !== organization.id && normalize(other.name) === name,
  );
  return ambiguous ? organization.id.slice(-6) : undefined;
}

/** Name for running text. Use it wherever an organization is named. */
export function getOrganizationLabel(
  organization: OrganizationSummary,
  organizations: readonly OrganizationSummary[],
): string {
  const idSuffix = getOrganizationIdSuffix(organization, organizations);
  return idSuffix ? `${organization.name} (${idSuffix})` : organization.name;
}

export function hasOrganizationNamed(
  name: string,
  organizations: readonly OrganizationSummary[],
): boolean {
  return organizations.some(
    (organization) => normalize(organization.name) === normalize(name),
  );
}
