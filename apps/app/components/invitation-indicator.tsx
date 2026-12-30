/** @file Says that there are invitations, on the buttons that lead to them. */

import { cn } from "@repo/ui";

/** Decorative: the accessible name of its button puts it into words. */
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
