import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import {
  CreateOrganizationDialog,
  OrganizationSwitcherProvider,
  OrganizationSwitchAlert,
} from "#components/organization";

import { Header } from "./header";
import { Sidebar } from "./sidebar";

// Tailwind's `sm`. Below it the sidebar is a drawer over the page.
const WIDE_MEDIA_QUERY = "(min-width: 40rem)";

interface LayoutProps {
  children: React.ReactNode;
}

export function Layout({ children }: LayoutProps) {
  const [isWide, setIsWide] = useState(
    () => window.matchMedia(WIDE_MEDIA_QUERY).matches,
  );
  const [isSidebarOpen, setIsSidebarOpen] = useState(isWide);
  const sidebarRef = useRef<HTMLElement>(null);
  const sidebarToggleRef = useRef<HTMLButtonElement>(null);

  // An open drawer covers the page, which must not take the focus meanwhile.
  const isDrawerOpen = isSidebarOpen && !isWide;

  function closeDrawer() {
    // Rendered first: the toggle is inert, and cannot take the focus, until then.
    flushSync(() => setIsSidebarOpen(false));
    sidebarToggleRef.current?.focus();
  }

  useEffect(() => {
    const wide = window.matchMedia(WIDE_MEDIA_QUERY);
    function handleChange() {
      setIsWide(wide.matches);
      if (wide.matches) return;
      // A closed sidebar is inert, which would drop the focus.
      if (sidebarRef.current?.contains(document.activeElement)) {
        sidebarToggleRef.current?.focus();
      }
      setIsSidebarOpen(false);
    }
    wide.addEventListener("change", handleChange);
    return () => wide.removeEventListener("change", handleChange);
  }, []);

  useEffect(() => {
    if (!isDrawerOpen) return;

    // The toggle that had the focus is inert now. Scrolling to an element that is
    // still sliding in could shift the layout.
    sidebarRef.current
      ?.querySelector<HTMLElement>("a[href], button")
      ?.focus({ preventScroll: true });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Elsewhere, as in a dialog, Escape is not meant for the sidebar.
      const focused = document.activeElement;
      if (focused !== document.body && !sidebarRef.current?.contains(focused)) {
        return;
      }
      closeDrawer();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isDrawerOpen]);

  return (
    // Above the pages, which unmount when `revalidateSession()` empties the
    // session cache: a switch and the create dialog have to outlive that.
    <OrganizationSwitcherProvider>
      <div className="h-dvh flex overflow-x-clip bg-background">
        <Sidebar
          ref={sidebarRef}
          isOpen={isSidebarOpen}
          onClose={closeDrawer}
          onNavigate={() => {
            if (!isWide) closeDrawer();
          }}
        />

        <div
          inert={isDrawerOpen}
          className="flex-1 flex flex-col overflow-hidden"
        >
          <Header
            sidebarToggleRef={sidebarToggleRef}
            isSidebarOpen={isSidebarOpen}
            onSidebarToggle={() => setIsSidebarOpen(!isSidebarOpen)}
          />
          <OrganizationSwitchAlert />

          <main className="flex-1 overflow-auto">
            <div className="h-full">{children}</div>
          </main>
        </div>
      </div>
      <CreateOrganizationDialog />
    </OrganizationSwitcherProvider>
  );
}
