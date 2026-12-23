import { Button } from "@repo/ui";
import { Menu, X } from "lucide-react";
import type { Ref } from "react";

import { OrganizationSwitcher } from "#components/organization";

import { SIDEBAR_ID } from "./constants";

interface HeaderProps {
  sidebarToggleRef: Ref<HTMLButtonElement>;
  isSidebarOpen: boolean;
  onSidebarToggle: () => void;
}

export function Header({
  sidebarToggleRef,
  isSidebarOpen,
  onSidebarToggle,
}: HeaderProps) {
  return (
    <header className="h-14 border-b bg-background flex shrink-0 items-center gap-1 px-3 sm:gap-2 sm:px-4">
      <Button
        ref={sidebarToggleRef}
        variant="ghost"
        size="icon"
        onClick={onSidebarToggle}
        className="size-11 sm:size-9"
        aria-label={isSidebarOpen ? "Close sidebar" : "Open sidebar"}
        aria-expanded={isSidebarOpen}
        aria-controls={SIDEBAR_ID}
      >
        {isSidebarOpen ? (
          <X className="h-5 w-5" />
        ) : (
          <Menu className="h-5 w-5" />
        )}
      </Button>

      <OrganizationSwitcher />
    </header>
  );
}
