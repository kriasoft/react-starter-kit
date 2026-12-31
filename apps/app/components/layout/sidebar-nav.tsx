import { Trans, useLingui } from "@lingui/react/macro";
import { getOrganizationSlugError } from "@repo/shared";
import { Link, type LinkProps } from "@tanstack/react-router";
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

import { WorkspaceSwitcher, useWorkspaceSwitcher } from "#components/workspace";
import { navigatesInPlace } from "#lib/link-click";
import { useIsBillingLinkVisible } from "#lib/queries/billing";
import type { TenantScope } from "#lib/queries/session";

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
  const { t } = useLingui();
  const { current } = useWorkspaceSwitcher();

  return (
    <div ref={ref} className="flex min-h-0 flex-1 flex-col">
      <TopRow closeButton={closeButton}>
        <WorkspaceSwitcher isReachable={isSidebarOpen} onPick={onPick} />
      </TopRow>
      <nav
        aria-label={t`Main`}
        className="flex min-h-0 flex-1 flex-col short:overflow-y-auto"
      >
        <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2 short:min-h-fit">
          {current && hasDashboard(current) && (
            <NavLink
              to="/$organizationSlug"
              params={{ organizationSlug: current.slug }}
              activeOptions={{ exact: true, includeSearch: false }}
              icon={Home}
              label={t`Dashboard`}
              onPick={onPick}
            />
          )}
        </div>
        {/* Outside the scrolling list, so that it stays in view, unless that would
            leave the list no room */}
        <div className="p-2">
          <NavLink
            to="/settings/account"
            icon={Settings}
            label={t`Settings`}
            onPick={onPick}
          />
        </div>
      </nav>
    </div>
  );
}

/** What belongs to the user, then what belongs to the organization in the switcher. */
export function SettingsNav({
  ref,
  isSidebarOpen,
  closeButton,
  onPick,
}: NavProps) {
  const { t } = useLingui();
  const { current, scope } = useWorkspaceSwitcher();

  return (
    <div ref={ref} className="flex min-h-0 flex-1 flex-col">
      <TopRow closeButton={closeButton}>
        {current && hasDashboard(current) && (
          <NavLink
            to="/$organizationSlug"
            params={{ organizationSlug: current.slug }}
            activeOptions={{ exact: true }}
            icon={ArrowLeft}
            label={t`Back to app`}
            onPick={onPick}
          />
        )}
      </TopRow>
      <nav
        aria-label={t`Settings`}
        className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-2 short:gap-1"
      >
        <div className="flex flex-col gap-1">
          <GroupHeading>
            <Trans>Personal</Trans>
          </GroupHeading>
          <NavLink
            to="/settings/account"
            icon={User}
            label={t`Account`}
            onPick={onPick}
          />
        </div>
        <div className="flex flex-col gap-1">
          <GroupHeading>
            <Trans>Workspace</Trans>
          </GroupHeading>
          <WorkspaceSwitcher isReachable={isSidebarOpen} onPick={onPick} />
          {current && (
            <>
              <NavLink
                to="/$organizationSlug/settings/general"
                params={{ organizationSlug: current.slug }}
                icon={Building2}
                label={t`General`}
                onPick={onPick}
              />
              <NavLink
                to="/$organizationSlug/settings/members"
                params={{ organizationSlug: current.slug }}
                icon={Users}
                label={t`Members`}
                onPick={onPick}
              />
            </>
          )}
          {current && scope && (
            <BillingLink
              scope={scope}
              organizationSlug={current.slug}
              onPick={onPick}
            />
          )}
        </div>
      </nav>
    </div>
  );
}

/** With a slug that breaks the rule, its URL can be another page, such as `/unsubscribe`. */
function hasDashboard({ slug }: { slug: string }): boolean {
  return !getOrganizationSlugError(slug);
}

function BillingLink({
  scope,
  organizationSlug,
  onPick,
}: {
  scope: TenantScope;
  organizationSlug: string;
  onPick: () => void;
}) {
  const { t } = useLingui();
  if (!useIsBillingLinkVisible(scope)) return null;

  return (
    <NavLink
      to="/$organizationSlug/settings/billing"
      params={{ organizationSlug }}
      icon={CreditCard}
      label={t`Billing`}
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

function GroupHeading({ children }: { children: ReactNode }) {
  return (
    <h2 className="px-3 py-1 text-xs font-medium text-muted-foreground">
      {children}
    </h2>
  );
}

function NavLink({
  icon: Icon,
  label,
  onPick,
  ...link
}: Pick<LinkProps, "to" | "params" | "activeOptions"> & {
  icon: LucideIcon;
  label: string;
  onPick: () => void;
}) {
  return (
    <Link
      {...link}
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
