import { useLingui } from "@lingui/react/macro";
import { Button, cn } from "@repo/ui";
import { PanelLeftClose, X } from "lucide-react";
import type { Ref, RefObject } from "react";

import { SignOutAlert } from "#components/sign-out-alert";
import type { useSignOut } from "#lib/queries/session";

import { AccountMenu } from "./account-menu";
import { SIDEBAR_ID } from "./constants";
import { ProductNav, SettingsNav } from "./sidebar-nav";
import { useSettingsScope } from "./use-settings-scope";

interface SidebarProps {
  ref: Ref<HTMLElement>;
  closeButtonRef: Ref<HTMLButtonElement>;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  isOpen: boolean;
  signOut: ReturnType<typeof useSignOut>;
  onClose: () => void;
  /** Something was picked that shows on the page. */
  onPick: () => void;
}

export function Sidebar({
  ref,
  closeButtonRef,
  fallbackFocusRef,
  isOpen,
  signOut,
  onClose,
  onPick,
}: SidebarProps) {
  const { t } = useLingui();
  const isSettings = useSettingsScope() !== undefined;
  const Nav = isSettings ? SettingsNav : ProductNav;

  return (
    <>
      {/* A drawer over the page below `md`, a column beside it above. It stays
          mounted for the transition, so `inert` keeps the keyboard and screen
          readers out while it is closed.

          `motion-safe`, because Tailwind puts `md:` after `motion-reduce:`, which
          would then not override the transitions. The duration needs it too: alone,
          it animates every property, the CSS default. */}
      <aside
        ref={ref}
        id={SIDEBAR_ID}
        aria-label={t`Sidebar`}
        inert={!isOpen}
        className={cn(
          // For the buttons, avatars and skeletons in it, which know only these
          "[--accent:var(--sidebar-accent)] [--muted:var(--sidebar-accent)]",
          "shrink-0 overflow-hidden bg-sidebar text-sidebar-foreground ease-in-out motion-safe:duration-200",
          "max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:w-72 motion-safe:max-md:transition-transform",
          "motion-safe:md:transition-[width]",
          isOpen
            ? "border-r border-sidebar-border max-md:translate-x-0 md:w-64"
            : "max-md:-translate-x-full md:w-0",
        )}
      >
        {/* Fixed width, so that the content does not reflow while the column
            closes. */}
        <div className="flex h-full flex-col max-md:w-72 md:w-64">
          <Nav
            // Remounts with the mode, and hands the next one the focus it had.
            key={isSettings ? "settings" : "product"}
            ref={handOverFocus}
            isSidebarOpen={isOpen}
            onPick={onPick}
            closeButton={
              <Button
                ref={closeButtonRef}
                variant="ghost"
                size="icon"
                onClick={onClose}
                className="shrink-0 text-muted-foreground hover:bg-accent/50 max-md:size-11"
                title={t`Close sidebar`}
                aria-label={t`Close sidebar`}
              >
                <PanelLeftClose className="max-md:hidden" />
                <X className="size-5 md:hidden" />
              </Button>
            }
          />
          {isOpen && signOut.error && (
            <SignOutAlert error={signOut.error} className="px-4 py-2" />
          )}
          <div className="border-t border-sidebar-border p-2">
            <AccountMenu
              signOut={signOut}
              isReachable={isOpen}
              fallbackFocusRef={fallbackFocusRef}
              onPick={onPick}
            />
          </div>
        </div>
      </aside>
      {/* The backdrop of the drawer, for the pointer only: the keyboard has Escape
          and the close button. */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-30 bg-black/50 transition-opacity duration-200 motion-reduce:transition-none md:hidden",
          !isOpen && "pointer-events-none opacity-0",
        )}
      />
    </>
  );
}

/**
 * "Settings" and "Back to app" disappear when followed, with the focus on them. So
 * does the switcher, if its menu closes before the next page is there.
 */
function handOverFocus(nav: HTMLElement | null) {
  return () => {
    const focused = document.activeElement;
    if (!focused || !nav?.contains(focused)) return;
    const next = focused.matches("[aria-haspopup]")
      ? "[aria-haspopup]"
      : '[aria-current="page"]';
    queueMicrotask(() => {
      if (nav.isConnected) return;
      document
        .getElementById(SIDEBAR_ID)
        ?.querySelector<HTMLElement>(next)
        ?.focus();
    });
  };
}
