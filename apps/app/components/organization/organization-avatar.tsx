import { Avatar, AvatarFallback, cn } from "@repo/ui";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Round for the user, square for an organization. Decorative: a name follows. */
export function OrganizationAvatar({
  name,
  isPersonal = false,
  isCurrent = false,
}: {
  name: string;
  isPersonal?: boolean;
  isCurrent?: boolean;
}) {
  const shape = isPersonal ? "rounded-full" : "rounded-md";

  return (
    <Avatar size="sm" aria-hidden className={shape}>
      <AvatarFallback
        className={cn(
          shape,
          "font-semibold",
          isCurrent
            ? "bg-primary text-primary-foreground"
            : // `muted` is the same color as the highlight of a menu item
              "group-data-[highlighted]:bg-background",
        )}
      >
        {graphemes.segment(name.trim()).containing(0)?.segment.toUpperCase()}
      </AvatarFallback>
    </Avatar>
  );
}
