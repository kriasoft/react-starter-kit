import { useMatches } from "@tanstack/react-router";
import { useEffect } from "react";

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** Names the page in the tab, the history and to screen readers. */
    title?: string;
  }
}

/**
 * Not the router's `head` option: it renders a second `<title>`, and browsers use
 * the first, which `index.html` needs while the app loads.
 */
export function DocumentTitle() {
  const title = useMatches({
    select: (matches) =>
      // An unknown path still matches the pages above it
      matches.some(({ _notFound }) => _notFound)
        ? "Page not found"
        : matches.findLast(({ staticData }) => staticData.title)?.staticData
            .title,
  });

  useEffect(() => {
    const appName = import.meta.env.VITE_APP_NAME;
    document.title = title ? `${title} – ${appName}` : appName;
  }, [title]);

  return null;
}
