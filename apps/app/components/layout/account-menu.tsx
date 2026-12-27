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
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  useId,
  useRef,
  useState,
} from "react";

import { MENU_ITEM_FOCUS_RING } from "#components/menu-item-styles";
import { THEME_OPTIONS } from "#components/theme-options";
import { UserIdentity } from "#components/user-identity";
import { focusFirstReachable } from "#lib/focus";
import { navigatesInPlace } from "#lib/link-click";
import { useSessionQuery, type useSignOut } from "#lib/queries/session";
import { useTheme } from "#lib/theme";
import { usePathChange } from "#lib/use-path-change";

const ITEM_CLASS = cn("min-h-11 md:min-h-9", MENU_ITEM_FOCUS_RING);
const THEME_ITEM_CLASS = cn(
  "size-11 cursor-default justify-center p-0 md:size-9 [&>span]:hidden",
  MENU_ITEM_FOCUS_RING,
  "data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground",
  "data-[state=checked]:focus:bg-primary data-[state=checked]:focus:text-primary-foreground",
  // The default ring blends into the chosen fill, so use the fill's text color
  "data-[state=checked]:focus-visible:ring-primary-foreground/70",
);
// Fits the menu on a phone on its side, where the items keep their height
const SEPARATOR_CLASS = "short:my-0";

function handleThemeKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
  const { key } = event;
  if (key !== "ArrowLeft" && key !== "ArrowRight") return;

  const options = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
  ).filter((item) => item.getAttribute("aria-disabled") !== "true");
  const focused =
    event.target instanceof Element
      ? event.target.closest<HTMLElement>('[role="menuitemradio"]')
      : null;
  const index = focused ? options.indexOf(focused) : -1;
  if (index === -1 || options.length === 0) return;

  event.preventDefault();
  const step = key === "ArrowRight" ? 1 : -1;
  options[(index + step + options.length) % options.length]?.focus();
}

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
        <div className="flex items-center justify-between gap-2 px-2">
          <DropdownMenuLabel
            id={themeLabelId}
            className="p-0 text-xs text-muted-foreground"
          >
            Theme
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            aria-labelledby={themeLabelId}
            value={theme}
            className="flex items-center gap-0.5"
            onKeyDown={handleThemeKeyDown}
          >
            {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
              <DropdownMenuRadioItem
                key={value}
                value={value}
                aria-label={label}
                title={label}
                className={THEME_ITEM_CLASS}
                onSelect={(event) => {
                  // Stays open, to compare the themes
                  event.preventDefault();
                  setTheme(value);
                }}
              >
                <Icon className="size-4 text-current" />
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </div>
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
