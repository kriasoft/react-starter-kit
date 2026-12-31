import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@repo/ui";
import { PanelLeftOpen } from "lucide-react";
import type { Ref } from "react";

import { InvitationDot } from "#components/invitation-indicator";
import { CurrentWorkspace, useWorkspaceSwitcher } from "#components/workspace";

import { SIDEBAR_ID } from "./constants";
import { useSettingsScope } from "./use-settings-scope";

interface HeaderProps {
  openButtonRef: Ref<HTMLButtonElement>;
  isSidebarOpen: boolean;
  onSidebarOpen: () => void;
}

/** Stands in for a closed sidebar: opens it, and says where the user is. */
export function Header({
  openButtonRef,
  isSidebarOpen,
  onSidebarOpen,
}: HeaderProps) {
  const { t } = useLingui();
  const settingsScope = useSettingsScope();
  const { receivedInvitations } = useWorkspaceSwitcher();
  const invitationCount = receivedInvitations.length;
  const openLabel = t`${plural(invitationCount, {
    0: "Open sidebar",
    one: "Open sidebar, # invitation",
    other: "Open sidebar, # invitations",
  })}`;

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b px-3 md:h-12">
      <Button
        ref={openButtonRef}
        variant="ghost"
        size="icon"
        onClick={onSidebarOpen}
        className="relative max-md:size-11"
        title={openLabel}
        aria-label={openLabel}
        aria-expanded={isSidebarOpen}
        aria-controls={SIDEBAR_ID}
      >
        <PanelLeftOpen />
        {invitationCount > 0 && (
          <InvitationDot className="absolute top-2 right-2 ring-2 ring-background md:top-1 md:right-1" />
        )}
      </Button>
      {/* An organization's name here would claim the personal settings for it */}
      {settingsScope === "personal" ? (
        <span className="text-sm font-semibold">
          <Trans>Settings</Trans>
        </span>
      ) : (
        <CurrentWorkspace />
      )}
      {settingsScope === "organization" && (
        <span className="shrink-0 text-sm text-muted-foreground">
          <span aria-hidden className="mr-2">
            /
          </span>
          <Trans>Settings</Trans>
        </span>
      )}
    </header>
  );
}
