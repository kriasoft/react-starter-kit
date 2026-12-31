import { Trans } from "@lingui/react/macro";
import { Input, Label } from "@repo/ui";
import { useEffect, useEffectEvent, useId, useRef } from "react";

/** The first segment of the organization's URLs. */
export function WorkspaceSlugField({
  value,
  onChange,
  submitted,
  error,
  disabled,
  readOnly,
}: {
  value: string;
  onChange: (value: string) => void;
  /** The value sent last, which `error` is about. */
  submitted: string | undefined;
  /** Why the API refused it, from `useSlugErrorMessage()`. */
  error: string | undefined;
  disabled?: boolean;
  readOnly?: boolean;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const shownError = value === submitted ? error : undefined;

  // Once per answer, not each time the refused value is back in the field
  const focusIfShown = useEffectEvent(() => {
    const input = inputRef.current;
    const active = document.activeElement;
    // Not if the user went on to another field meanwhile. The focus is in this form, or
    // on what is around it, such as the dialog that holds it during a request.
    if (
      shownError &&
      (input?.form?.contains(active) || active?.contains(input))
    ) {
      input?.focus();
    }
  });
  const hasError = Boolean(error); // Its text changes with the language
  useEffect(() => {
    if (hasError) focusIfShown();
  }, [hasError]);

  return (
    <div className="@container grid gap-1.5">
      <Label htmlFor={id}>
        <Trans>Workspace URL</Trans>
      </Label>
      {/* The host goes above the input where both on one line would hide the slug */}
      <div className="grid gap-1.5 @sm:flex @sm:gap-0">
        <span
          id={`${id}-host`}
          className="text-sm wrap-anywhere text-foreground/70 @sm:flex @sm:max-w-1/2 @sm:items-center @sm:rounded-l-md @sm:border @sm:border-r-0 @sm:border-input @sm:bg-muted @sm:px-3"
        >
          <span className="@sm:truncate">{window.location.host}</span>/
        </span>
        <Input
          ref={inputRef}
          id={id}
          className="h-11 sm:h-10 @sm:rounded-l-none"
          value={value}
          onChange={({ target }) => {
            const caret = target.selectionStart;
            // What a slug cannot have but people type. Replaced in the input first,
            // because a value that React changes moves the caret to the end.
            target.value = target.value.toLowerCase().replace(/\s/g, "-");
            target.setSelectionRange(caret, caret);
            onChange(target.value);
          }}
          placeholder="acme-inc"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
          disabled={disabled}
          readOnly={readOnly}
          aria-invalid={shownError !== undefined}
          aria-describedby={
            shownError ? `${id}-host ${id}-error` : `${id}-host`
          }
        />
      </div>
      {shownError && (
        <p
          id={`${id}-error`}
          role="alert"
          className="text-sm wrap-anywhere text-destructive"
        >
          {shownError}
        </p>
      )}
    </div>
  );
}
