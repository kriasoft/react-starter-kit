import { useMatches } from "@tanstack/react-router";

/**
 * Whom the open settings page is about, or `undefined` on a product page. From the
 * matches, not the location, which changes before the page does.
 */
export function useSettingsScope(): "personal" | "organization" | undefined {
  return useMatches({
    select: (matches) => {
      const routeId = matches.at(-1)?.routeId;
      if (routeId?.startsWith("/(app)/settings/")) return "personal";
      return routeId?.startsWith("/(app)/$organizationSlug/settings/")
        ? "organization"
        : undefined;
    },
  });
}
