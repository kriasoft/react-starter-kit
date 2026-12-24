import { Avatar, AvatarFallback, cn } from "@repo/ui";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Decorative: a name follows. */
export function OrganizationAvatar({
  name,
  isCurrent = false,
}: {
  name: string;
  isCurrent?: boolean;
}) {
  return (
    <Avatar size="sm" aria-hidden className="rounded-md">
      <AvatarFallback
        className={cn(
          "rounded-md font-semibold",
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
