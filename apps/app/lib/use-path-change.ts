import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";

/**
 * Calls back when the user goes to another page, however they got there: the
 * browser's Back button has no click to handle. Not when the current page reloads,
 * as it does after a switch of the organization.
 *
 * `leave` is before the next page loads, `arrive` once it has rendered.
 */
export function usePathChange(when: "leave" | "arrive", callback: () => void) {
  const router = useRouter();
  const onChange = useEffectEvent(callback);

  useEffect(
    () =>
      router.subscribe(
        when === "leave" ? "onBeforeLoad" : "onRendered",
        ({ fromLocation, pathChanged }) => {
          // The first page has no previous one
          if (fromLocation && pathChanged) onChange();
        },
      ),
    [router, when],
  );
}
