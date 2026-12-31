import { Trans, useLingui } from "@lingui/react/macro";
import { MAX_ORGANIZATION_NAME_LENGTH } from "@repo/shared";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "@repo/ui";
import { ORGANIZATION_ERROR_CODES } from "better-auth/client/plugins";
import { type RefObject, useEffect, useId, useRef, useState } from "react";

import { authConfig } from "#lib/auth-config";
import { hasOrganizationNamed } from "#lib/organization-names";
import { suggestOrganizationSlug } from "#lib/organization-slug";
import { useSlugErrorMessage } from "#lib/queries/organization";
import { usePathChange } from "#lib/use-path-change";

import { WorkspaceSlugField } from "./workspace-slug-field";
import { useWorkspaceSwitcher } from "./workspace-switcher-context";

export function CreateWorkspaceDialog() {
  const { isCreateDialogOpen, closeCreateDialog, restoreFocus } =
    useWorkspaceSwitcher();
  const contentRef = useRef<HTMLDivElement>(null);

  return (
    <Dialog
      open={isCreateDialogOpen}
      onOpenChange={(open) => {
        if (!open) closeCreateDialog();
      }}
    >
      <DialogContent
        ref={contentRef}
        className="max-h-[calc(100dvh-2rem)] scroll-py-6 overflow-y-auto sm:max-w-md"
        showCloseButton={false}
        onCloseAutoFocus={restoreFocus}
      >
        <DialogHeader className="text-left">
          <DialogTitle>
            <Trans>Create workspace</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>
              Each workspace has its own members, data and billing. You’ll be
              the owner and switch to it right away.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <CreateWorkspaceForm contentRef={contentRef} />
      </DialogContent>
    </Dialog>
  );
}

// Mounted with the dialog content, so every opening starts with an empty name.
function CreateWorkspaceForm({
  contentRef,
}: {
  contentRef: RefObject<HTMLDivElement | null>;
}) {
  const { t } = useLingui();
  const { closeCreateDialog, creation, organizations, createOrganization } =
    useWorkspaceSwitcher();
  const [name, setName] = useState("");
  const [editedSlug, setEditedSlug] = useState<string>();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Back closes an untouched dialog, as it closes a menu, but must not lose a
  // typed name or URL. A pending creation always has a name.
  usePathChange("leave", () => {
    if (name === "" && !editedSlug) closeCreateDialog();
  });

  const { isPending, isSuccess, submittedSlug } = creation;
  const slugError = useSlugErrorMessage(creation.error, submittedSlug);
  const error = slugError ? null : creation.error;
  const isLimitReached =
    error !== null &&
    "code" in error &&
    error.code ===
      ORGANIZATION_ERROR_CODES
        .YOU_HAVE_REACHED_THE_MAXIMUM_NUMBER_OF_ORGANIZATIONS.code;
  // Still locked after a success, while the dialog animates out.
  const isLocked = isPending || isSuccess;
  const trimmed = name.trim();
  // Follows the name until edited or sent
  const slug = editedSlug ?? suggestOrganizationSlug(trimmed);
  const canSubmit =
    !isLocked && !isLimitReached && trimmed !== "" && slug !== "";

  const hint =
    !isLocked && !isLimitReached && hasOrganizationNamed(trimmed, organizations)
      ? t`You already have a workspace with this name.`
      : "";

  // Disabling every control drops the focus to <body>, from where Tab reaches the
  // page behind. Radix keeps Tab inside only while its own content element, not
  // one of ours, has the focus.
  useEffect(() => {
    if (isPending) contentRef.current?.focus();
    else if (error) (isLimitReached ? closeRef : inputRef).current?.focus();
  }, [isPending, error, isLimitReached, contentRef]);

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        // Scripts and extensions can submit past the disabled button and the browser's
        // checks.
        if (!canSubmit) return;
        setEditedSlug(slug); // By which a retry finds what a failed attempt created
        createOrganization({ name: trimmed, slug });
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-name`}>
          <Trans>Workspace name</Trans>
        </Label>
        <Input
          ref={inputRef}
          id={`${id}-name`}
          className="h-11 sm:h-10"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Acme Inc"
          autoComplete="organization"
          // `required` alone accepts spaces. The browser says what is wrong.
          required
          pattern=".*\S.*"
          title={t`Enter at least one non-space character.`}
          maxLength={MAX_ORGANIZATION_NAME_LENGTH}
          disabled={isLocked || isLimitReached}
          aria-describedby={error ? `${id}-hint ${id}-error` : `${id}-hint`}
        />
        <output
          id={`${id}-hint`}
          className={hint ? "block text-sm text-muted-foreground" : "sr-only"}
        >
          {hint}
        </output>
      </div>

      <WorkspaceSlugField
        value={slug}
        onChange={setEditedSlug}
        submitted={submittedSlug}
        error={slugError}
        disabled={isLocked || isLimitReached}
      />

      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {isLimitReached
            ? t`You have reached the maximum number of workspaces.`
            : error.message || t(authConfig.errors.genericError)}
        </p>
      )}

      {/* In a row sooner than by default, or it does not fit a phone on its side */}
      <DialogFooter className="min-[30rem]:flex-row min-[30rem]:justify-end">
        <DialogClose asChild>
          <Button
            ref={closeRef}
            type="button"
            variant="outline"
            size="lg"
            className="max-sm:h-11"
            disabled={isLocked}
          >
            {isLimitReached ? t`Close` : t`Cancel`}
          </Button>
        </DialogClose>
        {!isLimitReached && (
          <Button
            type="submit"
            size="lg"
            className="max-sm:h-auto max-sm:min-h-11 max-sm:py-2 max-sm:whitespace-normal"
            // Not for an empty field: the browser says which one is missing
            disabled={isLocked}
          >
            {isLocked ? t`Creating...` : t`Create workspace`}
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}
