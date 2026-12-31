import { Trans } from "@lingui/react/macro";
import { Button, DialogClose, DialogFooter, Input } from "@repo/ui";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { matchesText } from "#lib/organization-names";

/**
 * Asks to type a text before something is deleted for good. Mount it with the dialog
 * content, so that every opening starts empty.
 */
export function DeleteForm({
  confirmationText,
  submitLabel,
  contentRef,
  isDeleting,
  error,
  onSubmit,
}: {
  /** Such as the name of what is deleted */
  confirmationText: string;
  submitLabel: string;
  /** The dialog, which takes the focus while the deletion runs */
  contentRef: RefObject<HTMLDivElement | null>;
  /** Until the page is gone, so also after a success */
  isDeleting: boolean;
  error: ReactNode;
  onSubmit: () => void;
}) {
  const id = useId();
  const [typed, setTyped] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  // A double press is faster than the render that disables the button
  const isSubmitted = useRef(false);
  const canSubmit = !isDeleting && matchesText(typed, confirmationText);
  const hasError = Boolean(error);

  // Disabling every control drops the focus to <body>, from where Tab reaches the
  // page behind. A form that loads after its dialog has to take the focus itself.
  useEffect(() => {
    if (isDeleting) {
      contentRef.current?.focus();
    } else {
      isSubmitted.current = false;
      inputRef.current?.focus();
    }
  }, [isDeleting, hasError, contentRef]);

  // An element, because `<Trans>` would read `<b>a</b>` in a string as a tag
  const phrase = <strong className="wrap-anywhere">{confirmationText}</strong>;

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        // Enter submits past the disabled button in some browsers
        if (!canSubmit || isSubmitted.current) return;
        isSubmitted.current = true;
        onSubmit();
      }}
    >
      <div className="grid gap-1.5">
        {/* Not a <label>, whose click would undo selecting the text to copy it */}
        <p id={`${id}-label`} className="text-sm leading-snug font-medium">
          <Trans>Type {phrase} to confirm</Trans>
        </p>
        <Input
          ref={inputRef}
          aria-labelledby={`${id}-label`}
          className="h-11 sm:h-10"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          disabled={isDeleting}
          aria-describedby={hasError ? `${id}-error` : undefined}
        />
      </div>

      {hasError && (
        <p
          id={`${id}-error`}
          role="alert"
          className="text-sm wrap-anywhere text-destructive"
        >
          {error}
        </p>
      )}

      <DialogFooter className="min-[30rem]:flex-row min-[30rem]:justify-end">
        <DialogClose asChild>
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="max-sm:h-11"
            disabled={isDeleting}
          >
            <Trans>Cancel</Trans>
          </Button>
        </DialogClose>
        <Button
          type="submit"
          variant="destructive"
          size="lg"
          className="max-sm:h-auto max-sm:min-h-11 max-sm:py-2 max-sm:whitespace-normal"
          disabled={!canSubmit}
        >
          {isDeleting ? <Trans>Deleting...</Trans> : submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}
