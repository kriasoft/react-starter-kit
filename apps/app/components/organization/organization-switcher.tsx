import { getOrganizationSlugError } from "@repo/core";
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuGroup,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Skeleton,
} from "@repo/ui";
import { Link, type LinkProps, useMatches } from "@tanstack/react-router";
import { Check, ChevronsUpDown, Plus, Users } from "lucide-react";
import { type FocusEvent, type ReactNode, useEffect } from "react";

import { MENU_ITEM_FOCUS_RING } from "#components/menu-item-styles";
import { navigatesInPlace } from "#lib/link-click";
import {
  getOrganizationIdSuffix,
  sortOrganizations,
} from "#lib/organization-names";
import type { Organization } from "#lib/queries/organization";

import { OrganizationAvatar } from "./organization-avatar";
import { useOrganizationSwitcher } from "./organization-switcher-context";

interface OrganizationSwitcherProps {
  /** False in a closed sidebar, which must not leave the open menu behind. */
  isReachable: boolean;
  /** Something was picked, as opposed to the menu being dismissed. */
  onPick: () => void;
}

/** Mount one at a time: its state and its trigger are shared. */
export function OrganizationSwitcher({
  isReachable,
  onPick,
}: OrganizationSwitcherProps) {
  const {
    organizations,
    current,
    labelOf,
    isMenuOpen,
    isCreateDialogOpen,
    triggerRef,
    openMenu,
    closeMenu,
    openCreateDialog,
    restoreFocus,
  } = useOrganizationSwitcher();

  // An effect, because the state belongs to the provider
  useEffect(() => {
    if (isMenuOpen && !isReachable) closeMenu();
  });

  // While the pages are held back too, see `MembershipGate`
  if (!current) {
    return (
      <div className="flex h-10 items-center gap-2 px-2">
        <Skeleton className="size-6" />
        <Skeleton className="h-3.5 w-28" />
      </div>
    );
  }

  return (
    <DropdownMenu
      open={isMenuOpen}
      onOpenChange={(open) => (open ? openMenu() : closeMenu())}
    >
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          variant="ghost"
          size="lg"
          className="w-full min-w-0 justify-start px-2 font-semibold has-[>svg]:px-2 hover:bg-accent/50 aria-expanded:bg-accent max-md:h-11"
          aria-label={`Switch organization, current: ${labelOf(current)}`}
        >
          <OrganizationName />
          <ChevronsUpDown className="ml-auto text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="start"
        collisionPadding={8} // The sidebar's `px-2`
        loop
        onFocus={focusCheckedItem}
        onKeyDown={(event) => {
          // Radix ignores Tab. `restoreFocus` moves the focus on close.
          if (event.key === "Tab") closeMenu();
        }}
        // As wide as the sidebar inside its padding. The trigger can be narrower.
        className="w-68 max-w-(--radix-dropdown-menu-content-available-width) md:w-60"
        // "Create organization" hands focus to the dialog instead.
        onCloseAutoFocus={(event) =>
          isCreateDialogOpen ? event.preventDefault() : restoreFocus(event)
        }
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-xs text-muted-foreground">
            Organizations
          </DropdownMenuLabel>
          <div className="max-h-72 overflow-y-auto">
            {sortOrganizations(organizations).map((organization) => {
              const idSuffix = getOrganizationIdSuffix(
                organization,
                organizations,
              );
              const isCurrent = organization.id === current.id;
              return (
                <SwitcherItem
                  key={organization.id}
                  organization={organization}
                  isCurrent={isCurrent}
                  textValue={labelOf(organization)}
                  onPick={onPick}
                >
                  <OrganizationAvatar
                    name={organization.name}
                    isCurrent={isCurrent}
                  />
                  <bdi dir="auto" className="min-w-0 wrap-anywhere">
                    {organization.name}
                  </bdi>
                  {idSuffix && <IdSuffix>{idSuffix}</IdSuffix>}
                </SwitcherItem>
              );
            })}
          </div>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          asChild
          className={cn("min-h-11 md:min-h-10", MENU_ITEM_FOCUS_RING)}
        >
          <Link
            to="/$organizationSlug/settings/members"
            params={{ organizationSlug: current.slug }}
            onClick={(event) => {
              if (navigatesInPlace(event)) onPick();
            }}
          >
            <span className="flex w-6 justify-center">
              <Users />
            </span>
            Members
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem
          className={cn("min-h-11 md:min-h-10", MENU_ITEM_FOCUS_RING)}
          onSelect={() => {
            openCreateDialog();
            onPick();
          }}
        >
          <span className="flex w-6 justify-center">
            <Plus />
          </span>
          Create organization
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Where the user is, when the sidebar with the switcher is closed. */
export function CurrentOrganization() {
  const { current } = useOrganizationSwitcher();
  if (!current) return null;

  return (
    <span className="flex min-w-0 items-center gap-2 text-sm font-semibold">
      <OrganizationName />
    </span>
  );
}

function OrganizationName() {
  const { current, organizations } = useOrganizationSwitcher();
  if (!current) return null;
  const idSuffix = getOrganizationIdSuffix(current, organizations);

  return (
    <>
      <OrganizationAvatar name={current.name} isCurrent />
      <bdi dir="auto" className="truncate" title={current.name}>
        {current.name}
      </bdi>
      {idSuffix && <IdSuffix>{idSuffix}</IdSuffix>}
    </>
  );
}

/** Radix would focus the first item, and a second Enter would pick it. */
function focusCheckedItem(event: FocusEvent<HTMLElement>) {
  const menu = event.currentTarget;
  if (event.target !== menu) return;
  // Radix also focuses the menu when the pointer leaves an item.
  if (menu.contains(event.relatedTarget)) return;

  event.preventDefault();
  menu.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
}

/** A link, so that it can also open the other organization in a new tab. */
function SwitcherItem({
  organization,
  isCurrent,
  textValue,
  onPick,
  children,
}: {
  organization: Organization;
  isCurrent: boolean;
  textValue: string;
  onPick: () => void;
  children: ReactNode;
}) {
  // The section stays, but not what in it belongs to the organization being left: a
  // page with more parameters, or the search params. The personal settings have no
  // counterpart, so they lead to the organization's settings.
  const section = useMatches({
    select: (matches) =>
      matches.findLast(
        ({ fullPath }) =>
          fullPath.startsWith("/$organizationSlug") &&
          fullPath.lastIndexOf("$") === 1,
      )?.fullPath,
    // The type has a trailing slash for index routes, which `to` removes itself
  }) as LinkProps["to"];

  return (
    <DropdownMenuItem
      asChild
      role="menuitemradio"
      aria-checked={isCurrent}
      // Typing a name moves the focus to its item. The text content would not
      // match, since it starts with the avatar's initial.
      textValue={textValue}
      className={cn("min-h-11 md:min-h-10", MENU_ITEM_FOCUS_RING)}
    >
      <Link
        // As `/` does, for a slug that breaks the rule
        to={
          getOrganizationSlugError(organization.slug)
            ? "/$organizationSlug/settings/general"
            : (section ?? "/$organizationSlug/settings")
        }
        params={{ organizationSlug: organization.slug }}
        onClick={(event) => {
          if (navigatesInPlace(event)) onPick();
        }}
      >
        {children}
        {isCurrent && <Check className="ml-auto" />}
      </Link>
    </DropdownMenuItem>
  );
}

function IdSuffix({ children }: { children: string }) {
  return (
    <span className="shrink-0 text-xs font-normal opacity-70">{children}</span>
  );
}
