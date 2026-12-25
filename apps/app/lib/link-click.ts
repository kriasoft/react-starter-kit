import type { MouseEvent } from "react";

/** Whether a click on a link leads there in this tab, not in a new one or nowhere. */
export function navigatesInPlace(event: MouseEvent): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}
