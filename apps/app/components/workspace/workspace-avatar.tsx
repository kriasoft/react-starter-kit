import { Avatar, AvatarFallback, cn } from "@repo/ui";

import { getAvatarInitial } from "#lib/avatar-initial";

/** Decorative: a name follows. */
export function WorkspaceAvatar({
  name,
  isCurrent = false,
}: {
  name: string;
  isCurrent?: boolean;
}) {
  return (
    <Avatar size="sm" aria-hidden className="rounded-md after:rounded-md">
      <AvatarFallback
        className={cn(
          "rounded-md font-semibold",
          isCurrent
            ? // `!`, because a focused menu item colors all the text in it
              "bg-primary text-primary-foreground!"
            : // `muted` is the same color as the highlight of a menu item
              "group-data-[highlighted]:bg-background",
        )}
      >
        {getAvatarInitial(name)}
      </AvatarFallback>
    </Avatar>
  );
}
