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
import { ChevronsUpDown, LoaderCircle, LogOut, User } from "lucide-react";
import { type RefObject, useId, useRef, useState } from "react";

import { MENU_ITEM_FOCUS_RING } from "#components/menu-item-styles";
import { THEME_OPTIONS } from "#components/theme-options";
import { UserIdentity } from "#components/user-identity";
import { focusFirstReachable } from "#lib/focus";
import { navigatesInPlace } from "#lib/link-click";
import { useSessionQuery, type useSignOut } from "#lib/queries/session";
import { useTheme } from "#lib/theme";
import { usePathChange } from "#lib/use-path-change";

const ITEM_CLASS = cn("min-h-11 md:min-h-9", MENU_ITEM_FOCUS_RING);
// Fits the menu on a phone on its side, where the items keep their height
const SEPARATOR_CLASS = "short:my-0";

interface AccountMenuProps {
  /** False in a closed sidebar, which must not leave the open menu behind. */
  isReachable: boolean;
  /** Takes the focus when the sidebar has closed under the menu. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /** From the layout, which also shows its failure. */
  signOut: ReturnType<typeof useSignOut>;
  onPick: () => void;
}

/** What belongs to the user, whichever organization the page is about. */
export function AccountMenu({
  isReachable,
  fallbackFocusRef,
  signOut,
  onPick,
}: AccountMenuProps) {
  const { data: session } = useSessionQuery();
  const { theme, setTheme } = useTheme();
  const [isOpen, setIsOpen] = useState(false);
  // A session that reloads replaces the menu, which would open again after it
  if (isOpen && !(isReachable && session?.user)) setIsOpen(false);
  usePathChange("leave", () => setIsOpen(false));
  const triggerRef = useRef<HTMLButtonElement>(null);
  const themeLabelId = useId();

  // Still loading, or reloading in `revalidateSession()`. A failure replaces the
  // whole layout, see `SessionGate`.
  if (!session?.user) {
    return (
      <div className="flex h-12 items-center gap-2 px-2">
        <Skeleton className="size-8 rounded-full" />
        <Skeleton className="h-4 w-24" />
      </div>
    );
  }
  const { user } = session;

  return (
    <DropdownMenu open={isOpen} onOpenChange={setIsOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          variant="ghost"
          // In the sidebar, `accent` is the same color as the avatar
          className="h-12 w-full justify-start px-2 has-[>svg]:px-2 hover:bg-accent/50 aria-expanded:bg-accent aria-expanded:**:data-[slot=avatar-fallback]:bg-sidebar"
          aria-label={["Account menu", user.name?.trim(), user.email]
            .filter(Boolean)
            .join(", ")}
        >
          <UserIdentity user={user} />
          {signOut.isPending ? (
            <LoaderCircle className="animate-spin text-muted-foreground motion-reduce:animate-none" />
          ) : (
            <ChevronsUpDown className="text-muted-foreground" />
          )}
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        side="top"
        align="start"
        collisionPadding={8}
        loop
        className="w-(--radix-dropdown-menu-trigger-width)"
        onKeyDown={(event) => {
          // Radix ignores Tab
          if (event.key === "Tab") setIsOpen(false);
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusFirstReachable(triggerRef.current, fallbackFocusRef.current);
        }}
      >
        <DropdownMenuItem asChild className={ITEM_CLASS}>
          <Link
            to="/settings/account"
            onClick={(event) => {
              if (navigatesInPlace(event)) onPick();
            }}
          >
            <User />
            Account
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator className={SEPARATOR_CLASS} />
        <DropdownMenuLabel
          id={themeLabelId}
          className="text-xs text-muted-foreground short:py-0"
        >
          Theme
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup aria-labelledby={themeLabelId} value={theme}>
          {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
            <DropdownMenuRadioItem
              key={value}
              value={value}
              className={ITEM_CLASS}
              onSelect={(event) => {
                // Stays open, to compare the themes
                event.preventDefault();
                setTheme(value);
              }}
            >
              {label}
              <Icon className="ml-auto text-muted-foreground" />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator className={SEPARATOR_CLASS} />
        <DropdownMenuItem
          className={ITEM_CLASS}
          disabled={signOut.isPending}
          onSelect={() => signOut.mutate()}
        >
          <LogOut />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
