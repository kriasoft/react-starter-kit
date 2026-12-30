import type { MessageDescriptor } from "@lingui/core";
import { useLingui } from "@lingui/react/macro";
import { useMatches } from "@tanstack/react-router";
import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useMemo,
  useState,
} from "react";

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** Names the page in the tab, the history and to screen readers. */
    title?: MessageDescriptor;
  }
}

// The setters only, which never change, so a new title renders no page again. They
// do nothing by default, so that a component can render alone in a test.
const TitleContext = createContext<{
  setOverride: (title: string | undefined) => void;
  setWorkspace: (label: string | undefined) => void;
}>({ setOverride: () => {}, setWorkspace: () => {} });

/** For what a page finds out only once it is open. The route's title is the default. */
export function useDocumentTitle(title: string) {
  const { setOverride } = use(TitleContext);
  useEffect(() => {
    setOverride(title);
    return () => setOverride(undefined);
  }, [title, setOverride]);
}

/** Tells apart tabs that show the same page of different organizations. */
export function useDocumentTitleWorkspace(label: string | undefined) {
  const { setWorkspace } = use(TitleContext);
  useEffect(() => {
    setWorkspace(label);
    return () => setWorkspace(undefined);
  }, [label, setWorkspace]);
}

/**
 * "Members – Acme Inc – App", or without the organization outside its pages.
 *
 * Not the router's `head` option: it renders a second `<title>`, and browsers use
 * the first, which `index.html` needs while the app loads.
 */
export function DocumentTitle({ children }: { children: ReactNode }) {
  const { t } = useLingui();
  const [override, setOverride] = useState<string>();
  const [workspace, setWorkspace] = useState<string>();
  const setters = useMemo(() => ({ setOverride, setWorkspace }), []);
  const routeTitle = useMatches({
    select: (matches) =>
      matches.findLast(({ staticData }) => staticData.title)?.staticData.title,
  });
  const parts = override
    ? [override]
    : [routeTitle && t(routeTitle), workspace];
  const title = [...parts, import.meta.env.VITE_APP_NAME]
    .filter(Boolean)
    .join(" – ");

  useEffect(() => {
    document.title = title;
  }, [title]);

  return <TitleContext value={setters}>{children}</TitleContext>;
}
