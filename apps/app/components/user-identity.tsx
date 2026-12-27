import { Avatar, AvatarFallback } from "@repo/ui";
import { User as UserIcon } from "lucide-react";

import type { User } from "#lib/auth";
import { getAvatarInitial } from "#lib/avatar-initial";

/** The name can be missing, because signing up by email code does not ask for one. */
export function UserIdentity({ user }: { user: User }) {
  const name = user.name?.trim();

  return (
    <>
      <Avatar aria-hidden>
        <AvatarFallback>
          {(name && getAvatarInitial(name)) || <UserIcon className="size-4" />}
        </AvatarFallback>
      </Avatar>
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-sm font-medium">
          {name || user.email}
        </span>
        {name && (
          <span className="block truncate text-xs font-normal opacity-70">
            {user.email}
          </span>
        )}
      </span>
    </>
  );
}
