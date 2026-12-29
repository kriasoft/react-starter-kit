import { getOrganizationSlugError } from "@repo/shared";

/**
 * A slug to start from. It can be taken, which only the API knows. Empty for a name
 * without Latin letters or digits, because made-up characters would help nobody
 * recognize the organization.
 */
export function suggestOrganizationSlug(name: string): string {
  const slug = name
    .normalize("NFKD") // Splits "é" into the letter and its accent
    .replace(/[\p{M}'’]/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-/, "")
    .slice(0, 50)
    .replace(/-$/, "");
  // Too short, or reserved
  return slug && getOrganizationSlugError(slug) ? `${slug}-workspace` : slug;
}
