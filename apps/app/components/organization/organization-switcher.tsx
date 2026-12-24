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
import { Check, ChevronsUpDown, LoaderCircle, Plus } from "lucide-react";
import type { FocusEvent, ReactNode } from "react";

import { getOrganizationIdSuffix } from "#lib/organization-names";

import { OrganizationAvatar } from "./organization-avatar";
import { useOrganizationSwitcher } from "./organization-switcher-context";

// The highlight alone is too faint to show the keyboard focus, and so is `ring`
// on top of it.
const ITEM_FOCUS_RING =
  "focus-visible:ring-2 focus-visible:ring-foreground/50 focus-visible:ring-inset";

export function OrganizationSwitcher() {
  const { announcement } = useOrganizationSwitcher();

  return (
    <>
      <Switcher />
      {/* Always mounted, or its first message is not announced. `aria-live`
          repeats what the role implies, because it is what keeps Radix from
          hiding the element while the create dialog closes. */}
      <output aria-live="polite" className="sr-only">
        {announcement}
      </output>
    </>
  );
}

function Switcher() {
  const {
    organizations,
    activeId,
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

  // While the pages are held back too, see `OrganizationGate`
  const active = organizations.find(({ id }) => id === activeId);
  if (!active) {
    return (
      <div className="flex items-center gap-2 px-2">
        <Skeleton className="size-6" />
        <Skeleton className="h-3.5 w-28" />
      </div>
    );
  }

  const activeIdSuffix = getOrganizationIdSuffix(active, organizations);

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
          className="min-w-0 shrink justify-start px-2 font-semibold has-[>svg]:px-2 aria-expanded:bg-accent max-sm:h-11 sm:max-w-70"
          aria-label={`Switch organization, current: ${labelOf(active)}`}
          aria-disabled={isSwitching || undefined}
        >
          <OrganizationAvatar name={active.name} isCurrent />
          <bdi dir="auto" className="truncate">
            {active.name}
          </bdi>
          {activeIdSuffix && <IdSuffix>{activeIdSuffix}</IdSuffix>}
          {isSwitching ? (
            <LoaderCircle className="animate-spin text-muted-foreground motion-reduce:animate-none" />
          ) : (
            <ChevronsUpDown className="text-muted-foreground" />
          )}
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="start"
        collisionPadding={12} // The header's `px-3` on phones
        loop
        onFocus={focusCheckedItem}
        onKeyDown={(event) => {
          // Radix ignores Tab. `restoreFocus` moves the focus on close.
          if (event.key === "Tab") closeMenu();
        }}
        className="w-78 max-w-(--radix-dropdown-menu-content-available-width) sm:w-70"
        // "Create organization" hands focus to the dialog instead.
        onCloseAutoFocus={(event) =>
          isCreateDialogOpen ? event.preventDefault() : restoreFocus(event)
        }
      >
        <DropdownMenuRadioGroup
          value={active.id}
          onValueChange={(value) => {
            const target = organizations.find(({ id }) => id === value);
            if (target) switchTo(target);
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
          className={cn("min-h-11 sm:min-h-10", ITEM_FOCUS_RING)}
          onSelect={() => openCreateDialog()}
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
        "group min-h-11 pl-2 sm:min-h-10 [&>span:first-child]:hidden",
        ITEM_FOCUS_RING,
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
