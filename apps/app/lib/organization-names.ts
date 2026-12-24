/** @file How organizations are named in the UI. */

export interface OrganizationSummary {
  id: string;
  name: string;
}

// HTML shows any run of whitespace as one space.
const normalize = (name: string) =>
  name.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * The last 6 characters of the ID when the name alone is ambiguous: names are
 * not unique, and "Personal" is what the UI calls having no organization.
 */
export function getOrganizationIdSuffix(
  organization: OrganizationSummary,
  organizations: readonly OrganizationSummary[],
): string | undefined {
  const name = normalize(organization.name);
  const ambiguous =
    name === "personal" ||
    organizations.some(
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
