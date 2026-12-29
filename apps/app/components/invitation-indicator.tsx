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

/** Instead of the dot, where the number fits. Decorative too. */
export function InvitationCount({ count }: { count: number }) {
  return (
    <span
      aria-hidden
      className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs text-primary-foreground tabular-nums"
    >
      {count}
    </span>
  );
}

/** For the accessible name of the button with the dot or the count. */
export const withInvitationCount = (label: string, count: number) =>
  count > 0 ? `${label}, ${formatCount(count, "invitation")}` : label;
