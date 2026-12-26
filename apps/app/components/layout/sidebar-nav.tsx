import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Building2,
  CreditCard,
  Home,
  type LucideIcon,
  Settings,
  User,
  Users,
} from "lucide-react";
import type { ReactNode, Ref } from "react";

import {
  OrganizationSwitcher,
  useOrganizationSwitcher,
} from "#components/organization";
import { navigatesInPlace } from "#lib/link-click";
import { useIsBillingLinkVisible } from "#lib/queries/billing";
import type { TenantScope } from "#lib/queries/session";
import type { FileRoutesByTo } from "#lib/routeTree.gen";

interface NavProps {
  ref: Ref<HTMLDivElement>;
  isSidebarOpen: boolean;
  closeButton: ReactNode;
  onPick: () => void;
}

/** The product. What configures the account or the organization is in `SettingsNav`. */
export function ProductNav({
  ref,
  isSidebarOpen,
  closeButton,
  onPick,
}: NavProps) {
  return (
    <div ref={ref} className="flex min-h-0 flex-1 flex-col">
      <TopRow closeButton={closeButton}>
        <OrganizationSwitcher isReachable={isSidebarOpen} onPick={onPick} />
      </TopRow>
      <nav
        aria-label="Main"
        className="flex min-h-0 flex-1 flex-col short:overflow-y-auto"
      >
        <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2 short:min-h-fit">
          <NavLink to="/" icon={Home} label="Dashboard" onPick={onPick} />
        </div>
        {/* Outside the scrolling list, so that it stays in view, unless that would
            leave the list no room */}
        <div className="p-2">
          <NavLink
            to="/settings/account"
            icon={Settings}
            label="Settings"
            onPick={onPick}
          />
        </div>
      </nav>
    </div>
  );
}

/** What belongs to the user, then what belongs to the active organization. */
export function SettingsNav({
  ref,
  isSidebarOpen,
  closeButton,
  onPick,
}: NavProps) {
  const { scope } = useOrganizationSwitcher();

  return (
    <div ref={ref} className="flex min-h-0 flex-1 flex-col">
      <TopRow closeButton={closeButton}>
        <NavLink to="/" icon={ArrowLeft} label="Back to app" onPick={onPick} />
      </TopRow>
      <nav
        aria-label="Settings"
        className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-2 short:gap-1"
      >
        <div className="flex flex-col gap-1">
          <GroupHeading>Personal</GroupHeading>
          <NavLink
            to="/settings/account"
            icon={User}
            label="Account"
            onPick={onPick}
          />
        </div>
        <div className="flex flex-col gap-1">
          <GroupHeading>Organization</GroupHeading>
          <OrganizationSwitcher isReachable={isSidebarOpen} onPick={onPick} />
          <NavLink
            to="/settings/general"
            icon={Building2}
            label="General"
            onPick={onPick}
          />
          <NavLink
            to="/settings/members"
            icon={Users}
            label="Members"
            onPick={onPick}
          />
          {scope && <BillingLink scope={scope} onPick={onPick} />}
        </div>
      </nav>
    </div>
  );
}

function BillingLink({
  scope,
  onPick,
}: {
  scope: TenantScope;
  onPick: () => void;
}) {
  if (!useIsBillingLinkVisible(scope)) return null;

  return (
    <NavLink
      to="/settings/billing"
      icon={CreditCard}
      label="Billing"
      onPick={onPick}
    />
  );
}

function TopRow({
  closeButton,
  children,
}: {
  closeButton: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex h-14 shrink-0 items-center gap-1 px-2 short:h-12">
      <div className="min-w-0 flex-1">{children}</div>
      {closeButton}
    </div>
  );
}

function GroupHeading({ children }: { children: string }) {
  return (
    <h2 className="px-3 py-1 text-xs font-medium text-muted-foreground">
      {children}
    </h2>
  );
}

function NavLink({
  to,
  icon: Icon,
  label,
  onPick,
}: {
  to: keyof FileRoutesByTo;
  icon: LucideIcon;
  label: string;
  onPick: () => void;
}) {
  return (
    <Link
      to={to}
      onClick={(event) => {
        if (navigatesInPlace(event)) onPick();
      }}
      className="flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-sidebar-ring max-md:min-h-11"
      inactiveProps={{
        className:
          "text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground",
      }}
      activeProps={{
        className: "bg-sidebar-accent text-sidebar-accent-foreground",
      }}
    >
      <Icon className="size-4 shrink-0" />
      <span>{label}</span>
    </Link>
  );
}
