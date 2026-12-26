import { useMatches } from "@tanstack/react-router";
import { atom, useAtomValue, useSetAtom } from "jotai";
import { useEffect } from "react";

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** Names the page in the tab, the history and to screen readers. */
    title?: string;
  }
}

const titleOverrideAtom = atom<string>();
const organizationLabelAtom = atom<string>();

/** For what a page finds out only once it is open. The route's title is the default. */
export function useDocumentTitle(title: string) {
  const setOverride = useSetAtom(titleOverrideAtom);
  useEffect(() => {
    setOverride(title);
    return () => setOverride(undefined);
  }, [title, setOverride]);
}

/** Tells apart tabs that show the same page of different organizations. */
export function useDocumentTitleOrganization(label: string | undefined) {
  const setLabel = useSetAtom(organizationLabelAtom);
  useEffect(() => {
    setLabel(label);
    return () => setLabel(undefined);
  }, [label, setLabel]);
}

/**
 * "Members – Acme Inc – App", or without the organization outside its pages.
 *
 * Not the router's `head` option: it renders a second `<title>`, and browsers use
 * the first, which `index.html` needs while the app loads.
 */
export function DocumentTitle() {
  const override = useAtomValue(titleOverrideAtom);
  const organization = useAtomValue(organizationLabelAtom);
  const routeTitle = useMatches({
    select: (matches) =>
      matches.findLast(({ staticData }) => staticData.title)?.staticData.title,
  });
  const parts = override ? [override] : [routeTitle, organization];
  const title = [...parts, import.meta.env.VITE_APP_NAME]
    .filter(Boolean)
    .join(" – ");

  useEffect(() => {
    document.title = title;
  }, [title]);

  return null;
}
