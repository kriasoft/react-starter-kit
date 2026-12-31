/**
 * @file The rule for organization slugs, which are the first segment of an
 * organization's URLs: `/acme/settings`. The API enforces it, the forms explain it,
 * and the site worker uses it to decide which paths can be such a URL. See
 * docs/adr/0020-organization-urls.md.
 */

/**
 * Words that cannot be a slug, because a page has or may get that URL, or because
 * an organization could pass for a part of this product.
 *
 * `apps/app/lib/edge-routing.test.ts` fails when a top-level route or marketing page
 * is missing. Before adding a word to a deployed project, check that no
 * organization uses it: the page would take over its URL, and the organization is
 * asked for another.
 */
const RESERVED_SLUGS: ReadonlySet<string> = new Set(
  [
    // App routes
    "invite login onboarding settings signup unsubscribe",

    // Marketing pages
    "404 about features pricing",

    // Routes and pages a product is likely to add
    "account accounts activity admin affiliates apps auth billing blog brand",
    "careers changelog checkout community company compare contact cookies create",
    "customers dashboard demo developer developers docs documentation download",
    "downloads enterprise events explore faq feedback forgot-password guide guides",
    "help home inbox integrations invitations invites jobs join learn legal logout",
    "marketplace members new news newsletter notifications oauth organization",
    "organizations partners passkeys password payment payments plans press preview",
    "privacy product products profile projects register reset-password resources",
    "roadmap sales search security share sign-in sign-out sign-up signin signout",
    "solutions sso status store subscribe subscription subscriptions support team",
    "teams templates terms trust user users verify verify-email welcome",
    "workspace workspaces",

    // Infrastructure and static files. Cloudflare answers /cdn-cgi/ itself.
    "api app assets cdn cdn-cgi css favicon files fonts graphql health images img index",
    "mail manifest mcp media public robots root sitemap static system trpc uploads",
    "webhook webhooks www",

    // What a bug puts in a URL
    "null undefined",
  ].flatMap((words) => words.split(" ")),
);

/** Why the slug cannot be used, as the API answers it, or `undefined`. */
export function getOrganizationSlugError(slug: string) {
  // No dot, so that a slug cannot be the name of a file. At least three characters,
  // which leaves language codes such as /en free.
  if (!/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(slug)) {
    return {
      code: "INVALID_ORGANIZATION_SLUG" as const,
      message:
        "Use 3 to 50 lowercase letters, numbers and hyphens, with no hyphen at either end.",
    };
  }
  if (RESERVED_SLUGS.has(slug)) {
    return {
      code: "RESERVED_ORGANIZATION_SLUG" as const,
      message: `“${slug}” is reserved. Choose another.`,
    };
  }
  return undefined;
}
