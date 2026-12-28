import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@repo/ui";
import { type RefObject, useRef, useState } from "react";

import { getErrorStatus } from "#lib/errors";
import { formatDate } from "#lib/format-date";
import {
  formatPlan,
  type Subscription,
  type useEndSubscription,
} from "#lib/queries/billing";

const focusElement = (element: HTMLElement | null) => element?.focus();

/**
 * Ends a subscription before its last paid day, after a confirmation. Stay mounted
 * when it cannot end now: a refetch can change that, or the user can lose the role,
 * while the dialog is open.
 */
export function EndSubscription({
  subscription,
  organizationLabel,
  end,
  isBusy,
  onEnded,
  headingRef,
}: {
  subscription: Subscription | null;
  organizationLabel: string;
  end: ReturnType<typeof useEndSubscription>;
  isBusy: boolean;
  onEnded: () => void;
  /** Gets the focus once the button is gone. */
  headingRef: RefObject<HTMLElement | null>;
}) {
  const [isOpen, setIsOpen] = useState(false);
  // As it was when the dialog opened, so that what is confirmed is what is sent
  const [shown, setShown] = useState<{
    plan: string;
    endNow: NonNullable<Subscription["endNow"]>;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // `isPending` arrives a moment later, and a double press can be faster
  const isSubmittingRef = useRef(false);

  // The API has said why, and would say it again. Any other failure leaves open
  // whether the subscription has ended, which only another attempt can tell.
  const status = getErrorStatus(end.error);
  const isRefused = status !== undefined && status < 500;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (end.isPending || (open && isBusy)) return;
        if (open) {
          if (!subscription?.endNow) return;
          end.reset();
          setShown({ plan: subscription.plan, endNow: subscription.endNow });
        }
        setIsOpen(open);
      }}
    >
      {subscription?.endNow && (
        <DialogTrigger asChild>
          <Button
            ref={triggerRef}
            size="lg"
            variant="ghost"
            className="text-destructive px-3 hover:text-destructive max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            aria-disabled={isBusy} // Keeps the focus, unlike `disabled`
          >
            End subscription now
          </Button>
        </DialogTrigger>
      )}
      {shown && (
        <DialogContent
          className="max-h-[calc(100dvh-2rem)] scroll-py-6 overflow-y-auto"
          showCloseButton={false}
          onCloseAutoFocus={(event) => {
            // Once the dialog is gone, so that its text does not change on the way
            if (end.isError) end.reset();
            if (triggerRef.current) return;
            event.preventDefault();
            headingRef.current?.focus();
          }}
        >
          {/* Left on phones too, like the list */}
          <DialogHeader className="text-left">
            <DialogTitle className="leading-snug wrap-anywhere">
              {isRefused
                ? "The subscription was not ended"
                : `End the subscription for ${organizationLabel} now?`}
            </DialogTitle>
            {isRefused ? (
              <DialogDescription key="refusal" role="alert">
                {end.error?.message}
              </DialogDescription>
            ) : (
              <DialogDescription>
                The {formatPlan(shown.plan)} plan is paid until{" "}
                {formatDate(shown.endNow.expectedCancelAt)} and does not renew.
                If you end it now:
              </DialogDescription>
            )}
          </DialogHeader>
          {!isRefused && (
            <ul className="list-disc space-y-1.5 pl-5 text-sm">
              <li>All members lose the paid benefits at once.</li>
              <li>There is no automatic refund or credit for the time left.</li>
              <li>
                Nothing is deleted: the organization and your account stay.
              </li>
              <li>This cannot be undone.</li>
            </ul>
          )}

          {end.error && !isRefused && (
            <p role="alert" className="text-sm text-destructive">
              We could not confirm that the subscription has ended. Try again:
              if it has, nothing more happens.
            </p>
          )}

          {/* Not reversed on phones: the safe choice comes first, as in the tab order */}
          <DialogFooter className="flex-col sm:flex-wrap">
            <DialogClose asChild>
              <Button
                // A refusal removes the button that had the focus
                ref={isRefused ? focusElement : undefined}
                variant="outline"
                size="lg"
                // Wraps on narrow phones, where a long date does not fit
                className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 max-sm:h-auto max-sm:min-h-11 max-sm:px-3 max-sm:py-2 max-sm:whitespace-normal"
                aria-disabled={end.isPending}
              >
                {end.error
                  ? "Close"
                  : `Keep access until ${formatDate(shown.endNow.expectedCancelAt)}`}
              </Button>
            </DialogClose>
            {!isRefused && (
              <Button
                variant="destructive"
                size="lg"
                className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                aria-disabled={end.isPending}
                onClick={() => {
                  // Not while animating out either
                  if (!isOpen || end.isSuccess || isSubmittingRef.current)
                    return;
                  isSubmittingRef.current = true;
                  end.mutate(shown.endNow, {
                    onSuccess: () => {
                      setIsOpen(false);
                      onEnded();
                    },
                    onSettled: () => {
                      isSubmittingRef.current = false;
                    },
                  });
                }}
              >
                {end.isPending
                  ? "Ending subscription..." // As wide as the label, so nothing moves
                  : end.error
                    ? "Try again"
                    : "End subscription now"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
