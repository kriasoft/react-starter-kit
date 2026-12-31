import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { getOrganizationSlugError } from "@repo/shared";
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
import { type FocusEvent, useId, useState } from "react";

import { InvitationCount } from "#components/invitation-indicator";
import { MENU_ITEM_FOCUS_RING } from "#components/menu-item-styles";
import { navigatesInPlace } from "#lib/link-click";
import {
  getDistinguishingSlug,
  type Organization,
  sortOrganizations,
} from "#lib/organization-names";
import { usePathChange } from "#lib/use-path-change";

import { WorkspaceAvatar } from "./workspace-avatar";
import { useWorkspaceSwitcher } from "./workspace-switcher-context";

interface WorkspaceSwitcherProps {
  /** False in a closed sidebar, which must not leave the open menu behind. */
  isReachable: boolean;
  /** Something was picked, as opposed to the menu being dismissed. */
  onPick: () => void;
}

/** Mount one at a time: its trigger is shared. */
export function WorkspaceSwitcher({
  isReachable,
  onPick,
}: WorkspaceSwitcherProps) {
  const { t } = useLingui();
  const {
    organizations,
    current,
    labelOf,
    receivedInvitations,
    listedOrganizations,
    refreshReceivedInvitations,
    isCreateDialogOpen,
    triggerRef,
    openCreateDialog,
    restoreFocus,
  } = useWorkspaceSwitcher();

  const invitationsLabelId = useId();

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  if (isMenuOpen && !isReachable) setIsMenuOpen(false);
  usePathChange("leave", () => setIsMenuOpen(false));

  // A switch keeps the section, but not what in it belongs to the organization being
  // left: a page with more parameters, or the search params. The personal settings
  // have no counterpart, so they lead to the organization's settings.
  const section = useMatches({
    select: (matches) =>
      matches.findLast(
        ({ fullPath }) =>
          fullPath.startsWith("/$organizationSlug") &&
          fullPath.lastIndexOf("$") === 1,
      )?.fullPath,
    // The type has a trailing slash for index routes, which `to` removes itself
  }) as LinkProps["to"];

  // The list is loading, or empty until `MembershipGate` has led to onboarding
  if (!current) {
    return (
      <div className="flex h-10 items-center gap-2 px-2">
        <Skeleton className="size-6" />
        <Skeleton className="h-3.5 w-28" />
      </div>
    );
  }

  const currentLabel = labelOf(current);
  const invitationCount = receivedInvitations.length;

  return (
    <DropdownMenu
      open={isMenuOpen}
      onOpenChange={(isOpen) => {
        setIsMenuOpen(isOpen);
        if (isOpen) refreshReceivedInvitations();
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          variant="ghost"
          size="lg"
          className="w-full min-w-0 justify-start px-2 font-semibold hover:bg-accent/50 aria-expanded:bg-accent max-md:h-11"
          aria-label={
            invitationCount > 0
              ? t`Switch workspace, current: ${currentLabel}, ${plural(invitationCount, { one: "# invitation", other: "# invitations" })}`
              : t`Switch workspace, current: ${currentLabel}`
          }
        >
          <WorkspaceName />
          <span className="ml-auto flex shrink-0 items-center gap-1.5">
            {invitationCount > 0 && <InvitationCount count={invitationCount} />}
            <ChevronsUpDown className="text-muted-foreground" />
          </span>
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="start"
        collisionPadding={8} // The sidebar's `px-2`
        loop
        onFocus={focusCheckedItem}
        onKeyDown={(event) => {
          // Radix ignores Tab. `restoreFocus` moves the focus on close.
          if (event.key === "Tab") setIsMenuOpen(false);
        }}
        // As wide as the sidebar inside its padding. The trigger can be narrower.
        className="w-68 max-w-(--radix-dropdown-menu-content-available-width) md:w-60"
        // "Create workspace" hands focus to the dialog instead.
        onCloseAutoFocus={(event) =>
          isCreateDialogOpen ? event.preventDefault() : restoreFocus(event)
        }
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-xs text-muted-foreground">
            <Trans>Workspaces</Trans>
          </DropdownMenuLabel>
          <div className="max-h-72 overflow-y-auto">
            {sortOrganizations(organizations).map((organization) => {
              const isCurrent = organization.id === current.id;
              return (
                <DropdownMenuItem
                  key={organization.id}
                  asChild
                  role="menuitemradio"
                  aria-checked={isCurrent}
                  // Typing a name moves the focus to its item. The text content would
                  // not match, since it starts with the avatar's initial.
                  textValue={labelOf(organization)}
                  // `group` for the avatar, which changes with the highlight
                  className={cn(
                    "group min-h-11 md:min-h-10",
                    MENU_ITEM_FOCUS_RING,
                  )}
                >
                  {/* A link, so that it can also open in a new tab */}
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
                    <WorkspaceIdentity
                      organization={organization}
                      listedOrganizations={listedOrganizations}
                      isCurrent={isCurrent}
                    />
                    {isCurrent && <Check className="ml-auto" />}
                  </Link>
                </DropdownMenuItem>
              );
            })}
          </div>
        </DropdownMenuGroup>
        {invitationCount > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup aria-labelledby={invitationsLabelId}>
              <DropdownMenuLabel
                id={invitationsLabelId}
                className="text-xs text-muted-foreground"
              >
                <Trans>Invitations</Trans>
              </DropdownMenuLabel>
              {receivedInvitations.map(({ id, organization }) => (
                <DropdownMenuItem
                  key={id}
                  asChild
                  textValue={organization.name}
                  className={cn(
                    "group min-h-11 md:min-h-10",
                    MENU_ITEM_FOCUS_RING,
                  )}
                >
                  <Link
                    to="/invite/$invitationId"
                    params={{ invitationId: id }}
                    onClick={(event) => {
                      if (navigatesInPlace(event)) onPick();
                    }}
                  >
                    <WorkspaceIdentity
                      organization={organization}
                      listedOrganizations={listedOrganizations}
                    />
                    {/* Or it would look like an organization to switch to */}
                    <span className="ml-auto shrink-0 text-xs opacity-70">
                      <Trans comment="Open an invitation, to accept or decline it">
                        Review
                      </Trans>
                    </span>
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </>
        )}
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
            <Trans>Members</Trans>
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
          <Trans>Create workspace</Trans>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function WorkspaceIdentity({
  organization,
  listedOrganizations,
  isCurrent,
}: {
  organization: Organization;
  listedOrganizations: readonly Organization[];
  isCurrent?: boolean;
}) {
  const slug = getDistinguishingSlug(organization, listedOrganizations);

  return (
    <>
      <WorkspaceAvatar name={organization.name} isCurrent={isCurrent} />
      <span className="grid min-w-0 leading-tight wrap-anywhere">
        <bdi dir="auto">{organization.name}</bdi>
        {slug && <span className="text-xs opacity-70">{slug}</span>}
      </span>
    </>
  );
}

/** Where the user is, when the sidebar with the switcher is closed. */
export function CurrentWorkspace() {
  const { current } = useWorkspaceSwitcher();
  if (!current) return null;

  return (
    <span className="flex min-w-0 items-center gap-2 text-sm font-semibold">
      <WorkspaceName />
    </span>
  );
}

function WorkspaceName() {
  const { current, organizations } = useWorkspaceSwitcher();
  if (!current) return null;
  const slug = getDistinguishingSlug(current, organizations);

  return (
    <>
      <WorkspaceAvatar name={current.name} isCurrent />
      <span className="grid min-w-0 text-left leading-tight">
        <bdi dir="auto" className="truncate" title={current.name}>
          {current.name}
        </bdi>
        {slug && (
          <span
            className="truncate text-xs font-normal opacity-70"
            title={slug}
          >
            {slug}
          </span>
        )}
      </span>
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
