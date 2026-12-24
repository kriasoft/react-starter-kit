import { Button } from "@repo/ui";
import { X } from "lucide-react";
import type { Ref } from "react";

import { UserMenu } from "#components/user-menu";

import { SIDEBAR_ID, sidebarItems } from "./constants";
import { SidebarNav } from "./sidebar-nav";

interface SidebarProps {
  ref: Ref<HTMLElement>;
  isOpen: boolean;
  onClose: () => void;
  onNavigate: () => void;
}

export function Sidebar({ ref, isOpen, onClose, onNavigate }: SidebarProps) {
  return (
    <>
      {/* A drawer over the page below `sm`, a column beside it above. Closing
          keeps the sidebar mounted so the transition can run, which leaves its
          links focusable and readable by screen readers while invisible. `inert`
          takes the whole subtree out of the tab order.

          `motion-safe`, because Tailwind puts `sm:` after `motion-reduce:`, which
          would then not override the transitions. The duration needs it too: alone,
          it animates every property, the CSS default. */}
      <aside
        ref={ref}
        id={SIDEBAR_ID}
        inert={!isOpen}
        className={`${
          isOpen
            ? "max-sm:translate-x-0 sm:w-64 border-r"
            : "max-sm:-translate-x-full sm:w-0"
        } max-sm:fixed max-sm:inset-y-0 max-sm:left-0 max-sm:z-40 max-sm:w-64 shrink-0 motion-safe:max-sm:transition-transform motion-safe:sm:transition-[width] motion-safe:duration-300 ease-in-out bg-background sm:bg-muted/50 overflow-hidden`}
      >
        <div className="h-full flex flex-col">
          <div className="h-14 flex shrink-0 items-center px-4 border-b">
            <span className="truncate text-lg font-semibold">
              {import.meta.env.VITE_APP_NAME}
            </span>
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              className="-mr-2 ml-auto size-11 sm:hidden"
              aria-label="Close sidebar"
            >
              <X className="h-5 w-5" />
            </Button>
          </div>
          <SidebarNav items={sidebarItems} onNavigate={onNavigate} />
          <div className="border-t p-4">
            <UserMenu />
          </div>
        </div>
      </aside>
      {/* The backdrop of the drawer, for the pointer only: the keyboard has Escape
          and the close button. */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-0 z-30 bg-black/50 transition-opacity duration-300 motion-reduce:transition-none sm:hidden ${
          isOpen ? "" : "pointer-events-none opacity-0"
        }`}
      />
    </>
  );
}
