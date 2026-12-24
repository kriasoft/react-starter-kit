import { Button } from "@repo/ui";
import { ORGANIZATION_ERROR_CODES } from "better-auth/client/plugins";

import { useOrganizationSwitcher } from "./organization-switcher-context";

/** Why the last switch failed, and where the user is now. */
export function OrganizationSwitchAlert() {
  const {
    failedSwitch,
    organizations,
    activeId,
    labelOf,
    isSessionUnconfirmed,
    triggerRef,
    switchTo,
  } = useOrganizationSwitcher();

  if (!failedSwitch) return null;
  const { error, target } = failedSwitch;

  // Retrying cannot help here. Compares the code, because the message is copy.
  const isRevoked =
    "code" in error &&
    error.code ===
      ORGANIZATION_ERROR_CODES.USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION.code;

  function describeActiveOrganization(): string {
    // The failed switch may have changed the session, so say nothing about it
    // until a refetch succeeds.
    if (isSessionUnconfirmed) return "";
    if (activeId === null) return " You’re in your personal account.";
    const active = organizations.find(({ id }) => id === activeId);
    return active ? ` You’re in ${labelOf(active)}.` : "";
  }

  return (
    <div
      // Can vanish at any time, and hands the switcher the focus it had.
      ref={(notice) => () => {
        if (!notice?.contains(document.activeElement)) return;
        queueMicrotask(() => {
          // Also runs on a re-render, which removes nothing
          if (!notice.isConnected) triggerRef.current?.focus();
        });
      }}
      role="alert"
      // Lets the keyboard scroll a long notice, which may have no button to focus
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      // Safe centering, or the start of a long notice could not be scrolled to
      className="flex max-h-[40dvh] min-h-12 shrink-0 items-center-safe gap-3 overflow-y-auto border-b px-6 py-1.5 text-sm focus-visible:ring-2 focus-visible:ring-foreground/50 focus-visible:outline-none focus-visible:ring-inset"
    >
      <p className="min-w-0 flex-1 wrap-anywhere">
        <span className="text-destructive">
          {isRevoked
            ? `You no longer have access to ${labelOf(target)}.`
            : `Couldn’t switch to ${labelOf(target)}.`}
        </span>
        {describeActiveOrganization()}
      </p>
      {!isRevoked && (
        <Button
          variant="outline"
          className="max-sm:h-11"
          onClick={() => switchTo(target)}
        >
          Try again
        </Button>
      )}
    </div>
  );
}
