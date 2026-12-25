import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Skeleton,
} from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { Check, ChevronsUpDown, LoaderCircle, Plus, Users } from "lucide-react";
import { type FocusEvent, type ReactNode, useEffect } from "react";

import { MENU_ITEM_FOCUS_RING } from "#components/menu-item-styles";
import { navigatesInPlace } from "#lib/link-click";
import {
  getOrganizationIdSuffix,
  type OrganizationSummary,
} from "#lib/organization-names";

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
    activeId,
    active,
    labelOf,
    isSwitching,
    isMenuOpen,
    isCreateDialogOpen,
    triggerRef,
    openMenu,
    closeMenu,
    openCreateDialog,
    restoreFocus,
    switchTo,
  } = useOrganizationSwitcher();

  // An effect, because the state belongs to the provider
  useEffect(() => {
    if (isMenuOpen && !isReachable) closeMenu();
  });

  // While the pages are held back too, see `OrganizationGate`
  if (!active) {
    return (
      <div className="flex h-10 items-center gap-2 px-2">
        <Skeleton className="size-6" />
        <Skeleton className="h-3.5 w-28" />
      </div>
    );
  }

  const sorted = organizations.toSorted(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );

  return (
    <DropdownMenu
      open={isMenuOpen}
      onOpenChange={(open) => (open ? openMenu() : closeMenu())}
    >
      <DropdownMenuTrigger asChild>
        {/* `aria-disabled`, because `disabled` would drop the focus that
            returns here when the menu closes. `openMenu` ignores the click. */}
        <Button
          ref={triggerRef}
          variant="ghost"
          size="lg"
          className="w-full min-w-0 justify-start px-2 font-semibold has-[>svg]:px-2 hover:bg-accent/50 aria-expanded:bg-accent max-md:h-11"
          aria-label={`Switch organization, current: ${labelOf(active)}`}
          aria-disabled={isSwitching || undefined}
        >
          <OrganizationName organization={active} />
          {isSwitching ? (
            <LoaderCircle className="ml-auto animate-spin text-muted-foreground motion-reduce:animate-none" />
          ) : (
            <ChevronsUpDown className="ml-auto text-muted-foreground" />
          )}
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
        <DropdownMenuRadioGroup
          value={active.id}
          onValueChange={(value) => {
            const target = organizations.find(({ id }) => id === value);
            if (!target || target.id === activeId) return;
            switchTo(target);
            onPick();
          }}
        >
          <DropdownMenuLabel className="text-xs text-muted-foreground">
            Organizations
          </DropdownMenuLabel>
          <div className="max-h-72 overflow-y-auto">
            {sorted.map((organization) => {
              const idSuffix = getOrganizationIdSuffix(
                organization,
                organizations,
              );
              return (
                <SwitcherItem
                  key={organization.id}
                  value={organization.id}
                  textValue={labelOf(organization)}
                >
                  <OrganizationAvatar
                    name={organization.name}
                    isCurrent={organization.id === activeId}
                  />
                  <bdi dir="auto" className="min-w-0 wrap-anywhere">
                    {organization.name}
                  </bdi>
                  {idSuffix && <IdSuffix>{idSuffix}</IdSuffix>}
                </SwitcherItem>
              );
            })}
          </div>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          asChild
          className={cn("min-h-11 md:min-h-10", MENU_ITEM_FOCUS_RING)}
        >
          <Link
            to="/settings/members"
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
export function ActiveOrganization() {
  const { active, isSwitching } = useOrganizationSwitcher();
  if (!active) return null;

  return (
    <span className="flex min-w-0 items-center gap-2 text-sm font-semibold">
      <OrganizationName organization={active} />
      {isSwitching && (
        <LoaderCircle className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" />
      )}
    </span>
  );
}

function OrganizationName({
  organization,
}: {
  organization: OrganizationSummary;
}) {
  const { organizations } = useOrganizationSwitcher();
  const idSuffix = getOrganizationIdSuffix(organization, organizations);

  return (
    <>
      <OrganizationAvatar name={organization.name} isCurrent />
      <bdi dir="auto" className="truncate" title={organization.name}>
        {organization.name}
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

function SwitcherItem({
  value,
  textValue,
  children,
}: {
  value: string;
  textValue: string;
  children: ReactNode;
}) {
  return (
    <DropdownMenuRadioItem
      value={value}
      // Typing a name moves the focus to its item. The text content would not
      // match, since it starts with the avatar's initial.
      textValue={textValue}
      // The component draws a dot on the left. Hide it for a check on the right.
      className={cn(
        "group min-h-11 pl-2 md:min-h-10 [&>span:first-child]:hidden",
        MENU_ITEM_FOCUS_RING,
      )}
    >
      {children}
      <Check className="ml-auto hidden group-aria-checked:block" />
    </DropdownMenuRadioItem>
  );
}

function IdSuffix({ children }: { children: string }) {
  return (
    <span className="shrink-0 text-xs font-normal opacity-70">{children}</span>
  );
}
