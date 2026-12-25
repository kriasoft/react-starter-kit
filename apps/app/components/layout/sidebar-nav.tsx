import { Link } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";

import type { FileRoutesByTo } from "#lib/routeTree.gen";

interface SidebarNavItem {
  icon: LucideIcon;
  label: string;
  to: keyof FileRoutesByTo;
}

interface SidebarNavProps {
  items: readonly SidebarNavItem[];
  onNavigate: () => void;
}

export function SidebarNav({ items, onNavigate }: SidebarNavProps) {
  return (
    <nav className="flex-1 overflow-y-auto p-4 space-y-1">
      {items.map((item) => (
        <Link
          key={item.to}
          to={item.to}
          onClick={(event) => {
            // Opens a new tab or window, or nothing at all
            const staysOnPage =
              event.defaultPrevented ||
              event.button !== 0 ||
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey ||
              event.altKey;
            if (!staysOnPage) onNavigate();
          }}
          className="flex items-center gap-3 px-3 py-2 max-sm:min-h-11 rounded-md text-sm font-medium transition-colors"
          // Hover only where the link is not the current page, so it never
          // shifts the active item's background.
          inactiveProps={{
            className: "hover:bg-accent hover:text-accent-foreground",
          }}
          // The drawer is `bg-background`, so accent is what separates the active
          // item there. The sidebar is `bg-muted/50`, where accent is too close,
          // so from `sm` the item is raised to the background with a shadow.
          activeProps={{
            className:
              "bg-accent text-accent-foreground ring-1 ring-border sm:bg-background sm:shadow-sm",
          }}
        >
          <item.icon className="h-4 w-4" />
          <span>{item.label}</span>
        </Link>
      ))}
    </nav>
  );
}
