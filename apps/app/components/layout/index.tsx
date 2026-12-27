import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import {
  CreateOrganizationDialog,
  OrganizationSwitcherProvider,
} from "#components/organization";
import { SignOutAlert } from "#components/sign-out-alert";
import { useSignOut } from "#lib/queries/session";
import { usePathChange } from "#lib/use-path-change";

import { Header } from "./header";
import { Sidebar } from "./sidebar";

// Tailwind's `md`. Below it the sidebar is a drawer over the page.
const WIDE_MEDIA_QUERY = "(min-width: 48rem)";

interface LayoutProps {
  children: React.ReactNode;
}

export function Layout({ children }: LayoutProps) {
  const openButtonRef = useRef<HTMLButtonElement>(null);

  return (
    // Keyed by user. Above the pages, because the sidebar has the switcher, and
    // above the shell, which must not show the next user a failed sign-out.
    <OrganizationSwitcherProvider fallbackFocusRef={openButtonRef}>
      <Shell openButtonRef={openButtonRef}>{children}</Shell>
      <CreateOrganizationDialog />
    </OrganizationSwitcherProvider>
  );
}

interface ShellProps extends LayoutProps {
  openButtonRef: RefObject<HTMLButtonElement | null>;
}

function Shell({ openButtonRef, children }: ShellProps) {
  const [isWide, setIsWide] = useState(
    () => window.matchMedia(WIDE_MEDIA_QUERY).matches,
  );
  const [isSidebarOpen, setIsSidebarOpen] = useState(isWide);
  // Here, so that a failure shows on whichever side is in reach when it arrives.
  const signOut = useSignOut();
  const sidebarRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLElement>(null);

  // An open drawer covers the page, which must not take the focus meanwhile.
  const isDrawerOpen = isSidebarOpen && !isWide;

  // The button that opens the sidebar and the one that closes it hand each other
  // the focus. Rendered first: until then the other one is inert or missing.
  function openSidebar() {
    flushSync(() => setIsSidebarOpen(true));
    // Scrolling to an element that is still sliding in could shift the layout.
    closeButtonRef.current?.focus({ preventScroll: true });
  }

  function closeSidebar() {
    flushSync(() => setIsSidebarOpen(false));
    openButtonRef.current?.focus();
  }

  // A pick in the drawer closes it, see `onPick` below, but Back is not a pick. In a
  // microtask, because an effect can navigate too, and React cannot flush during one.
  usePathChange("leave", () => {
    if (isDrawerOpen) queueMicrotask(closeSidebar);
  });

  // Not while it is pending: that would hide a failure that arrives on the next page.
  usePathChange("leave", () => {
    if (signOut.isError) signOut.reset();
  });

  // The link that led here may be gone with its page, and the focus with it. After
  // the sidebar has had its turn, see `handOverFocus()`.
  usePathChange("arrive", () =>
    queueMicrotask(() => {
      if (document.activeElement !== document.body) return;
      const main = mainRef.current;
      // Back restores the scroll position, and the heading can then be out of
      // sight, where Tab would jump to.
      if (!main || main.scrollTop > 0) return;
      const heading = main.querySelector("h1");
      if (!heading) return;
      heading.tabIndex = -1;
      heading.focus();
    }),
  );

  useEffect(() => {
    const wide = window.matchMedia(WIDE_MEDIA_QUERY);
    function handleChange() {
      const hadFocus = sidebarRef.current?.contains(document.activeElement);
      flushSync(() => {
        setIsWide(wide.matches);
        if (!wide.matches) setIsSidebarOpen(false);
      });
      // A closed sidebar is inert, which drops the focus.
      if (!wide.matches && hadFocus) openButtonRef.current?.focus();
    }
    wide.addEventListener("change", handleChange);
    return () => wide.removeEventListener("change", handleChange);
  }, [openButtonRef]);

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    // Menus and dialogs prevent the default of an Escape that is theirs
    if (event.key !== "Escape" || event.defaultPrevented) return;
    closeSidebar();
  });
  useEffect(() => {
    if (!isDrawerOpen) return;

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isDrawerOpen]);

  return (
    <div className="h-dvh flex overflow-x-clip bg-background">
      <Sidebar
        ref={sidebarRef}
        closeButtonRef={closeButtonRef}
        fallbackFocusRef={openButtonRef}
        isOpen={isSidebarOpen}
        signOut={signOut}
        onClose={closeSidebar}
        // Whatever the user picks in the drawer shows on the page under it
        onPick={() => {
          if (isDrawerOpen) closeSidebar();
        }}
      />

      <div
        inert={isDrawerOpen}
        className="min-w-0 flex-1 flex flex-col overflow-hidden"
      >
        {!(isWide && isSidebarOpen) && (
          <Header
            openButtonRef={openButtonRef}
            isSidebarOpen={isSidebarOpen}
            onSidebarOpen={openSidebar}
          />
        )}
        {!isSidebarOpen && signOut.error && (
          <SignOutAlert error={signOut.error} className="border-b px-6 py-2" />
        )}

        {/* Scrolls instead of the window, see `createRouter()`. `relative`
            contains the `sr-only` elements, which are `absolute` and would
            lengthen the document. */}
        <main
          ref={mainRef}
          data-scroll-restoration-id="main"
          className="relative flex-1 overflow-auto [&_h1]:outline-none"
        >
          <div className="h-full">{children}</div>
        </main>
      </div>
    </div>
  );
}
