/** @file Says that there are invitations, on the buttons that lead to them. */

import { cn } from "@repo/ui";

import { formatCount } from "#lib/format-count";

/** Decorative: `withInvitationCount()` puts it into words. */
export function InvitationDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("size-2 rounded-full bg-primary", className)}
    />
  );
}

/** For the accessible name of the button with the dot. */
export const withInvitationCount = (label: string, count: number) =>
  count > 0 ? `${label}, ${formatCount(count, "invitation")}` : label;
