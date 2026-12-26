import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Label,
} from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { type RefObject, useEffect, useId, useRef, useState } from "react";

import { authConfig } from "#lib/auth-config";
import {
  matchesName,
  MAX_ORGANIZATION_NAME_LENGTH,
} from "#lib/organization-names";
import { useBillingQuery } from "#lib/queries/billing";
import {
  isLiveSubscriptionError,
  useDeleteOrganization,
  useRenameOrganization,
} from "#lib/queries/organization";
import type { TenantScope } from "#lib/queries/session";

import { useOrganizationSwitcher } from "./organization-switcher-context";

export function OrganizationNameCard({
  scope,
  canRename,
}: {
  scope: TenantScope;
  canRename: boolean;
}) {
  const id = useId();
  const { active, isSwitching } = useOrganizationSwitcher();
  const rename = useRenameOrganization(scope);
  // Follows the name until edited
  const [draft, setDraft] = useState<string>();
  const name = active?.name ?? "";
  const isLocked = rename.isPending || isSwitching;
  // Saving an untouched name could undo a rename this page has not loaded yet
  const canSave = !isLocked && (draft ?? name).trim() !== name;
  // By name, not by `isSuccess`: a lost response can hide a success, and the
  // message has to go once somebody else renames it.
  const isSaved = !rename.isPending && rename.variables === name;
  // Once saved, the input follows the name again. `isSuccess` too, because somebody
  // else's name can arrive before this renders with the saved one.
  if ((rename.isSuccess || isSaved) && draft !== undefined) setDraft(undefined);

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Name</h2>
        </CardTitle>
        <CardDescription>
          {canRename
            ? "Shown to everyone in the organization, and in its invitations."
            : "Only owners and admins can change it."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {canRename ? (
          <form
            className="grid gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              if (!canSave) return;
              rename.mutate((draft ?? name).trim());
            }}
          >
            <Label htmlFor={`${id}-name`}>Organization name</Label>
            <div className="flex gap-2 max-md:flex-col">
              <Input
                id={`${id}-name`}
                className="h-11 sm:h-10"
                value={draft ?? name}
                onChange={(event) => {
                  setDraft(event.target.value);
                  rename.reset(); // The result was for the old draft
                }}
                readOnly={isLocked}
                // `required` alone accepts spaces. The browser says what is wrong.
                required
                pattern=".*\S.*"
                title="Enter at least one non-space character."
                maxLength={MAX_ORGANIZATION_NAME_LENGTH}
                autoComplete="organization"
              />
              <Button
                type="submit"
                size="lg"
                className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                aria-disabled={!canSave} // Keeps the focus, unlike `disabled`
              >
                {rename.isPending ? "Saving..." : "Save name"}
              </Button>
            </div>
          </form>
        ) : (
          <p className="text-sm font-medium wrap-anywhere">{name}</p>
        )}
        {rename.error && draft !== undefined && (
          <p role="alert" className="text-sm text-destructive">
            {rename.error.message || authConfig.errors.genericError}
          </p>
        )}
        {/* Mounted before the message, or the first one is not announced */}
        <output
          className={isSaved ? "text-sm text-muted-foreground" : "sr-only"}
        >
          {isSaved && "Name saved."}
        </output>
      </CardContent>
    </Card>
  );
}

export function DeleteOrganizationCard({ scope }: { scope: TenantScope }) {
  const { active, labelOf, isSwitching, announceActiveOrganization } =
    useOrganizationSwitcher();
  const billing = useBillingQuery(scope);
  const deletion = useDeleteOrganization(
    scope.userId,
    announceActiveOrganization,
  );
  const [isOpen, setIsOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  if (!active) return null;
  const label = labelOf(active);

  // Shows a notice but does not disable the button: the row can be stale, and the
  // API asks Stripe
  const subscription = billing.data?.enabled && billing.data.subscription;

  return (
    <Card className="border-destructive/50">
      <CardHeader>
        <CardTitle>
          <h2>Delete organization</h2>
        </CardTitle>
        <CardDescription className="wrap-anywhere">
          Permanently deletes {label} for everyone in it.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-4">
        {subscription && (
          <SubscriptionNotice cancelAt={subscription.cancelAt} />
        )}
        <Dialog
          open={isOpen}
          onOpenChange={(open) => {
            if (deletion.isPending) return;
            if (open) deletion.reset();
            setIsOpen(open);
          }}
        >
          <DialogTrigger asChild>
            <Button
              variant="destructive"
              size="lg"
              className="max-sm:h-11"
              disabled={isSwitching}
            >
              Delete organization
            </Button>
          </DialogTrigger>
          <DialogContent
            ref={contentRef}
            className="max-h-[calc(100dvh-2rem)] scroll-py-6 overflow-y-auto sm:max-w-md"
            showCloseButton={false}
          >
            <DialogHeader>
              <DialogTitle className="leading-snug wrap-anywhere">
                Delete {label}?
              </DialogTitle>
              <DialogDescription>
                All its members lose access, and its data and pending
                invitations are deleted. This cannot be undone.
              </DialogDescription>
            </DialogHeader>
            <DeleteForm
              name={active.name}
              contentRef={contentRef}
              isLocked={isSwitching || deletion.isPending || deletion.isSuccess}
              isPending={deletion.isPending}
              error={deletion.error}
              onSubmit={() => {
                if (!isOpen) return; // Enter, while animating out
                deletion.mutate(scope.organizationId);
              }}
            />
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}

// Mounted with the dialog content, so every opening starts empty.
function DeleteForm({
  name,
  contentRef,
  isLocked,
  isPending,
  error,
  onSubmit,
}: {
  name: string;
  contentRef: RefObject<HTMLDivElement | null>;
  isLocked: boolean;
  isPending: boolean;
  error: Error | null;
  onSubmit: () => void;
}) {
  const id = useId();
  const [typed, setTyped] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const canSubmit = !isLocked && matchesName(typed, name);

  // Disabling every control drops the focus to <body>, from where Tab reaches the
  // page behind.
  useEffect(() => {
    if (isPending) contentRef.current?.focus();
    else if (error) inputRef.current?.focus();
  }, [isPending, error, contentRef]);

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        // Enter submits past the disabled button in some browsers
        if (canSubmit) onSubmit();
      }}
    >
      <div className="grid gap-1.5">
        {/* Not a <label>, whose click would undo selecting the name to copy it */}
        <p id={`${id}-label`} className="text-sm leading-snug font-medium">
          Type <strong className="wrap-anywhere">{name}</strong> to confirm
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
          disabled={isLocked}
          aria-describedby={error ? `${id}-error` : undefined}
        />
      </div>

      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {isLiveSubscriptionError(error) ? (
            <>
              Not deleted: Stripe still has a subscription for this
              organization, which has to end first. In <BillingLink />, you can
              cancel it or see when it ends. A new one can take a few minutes to
              appear there.
            </>
          ) : (
            error.message || authConfig.errors.genericError
          )}
        </p>
      )}

      <DialogFooter className="min-[30rem]:flex-row min-[30rem]:justify-end">
        <DialogClose asChild>
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="max-sm:h-11"
            disabled={isPending}
          >
            Cancel
          </Button>
        </DialogClose>
        <Button
          type="submit"
          variant="destructive"
          size="lg"
          className="max-sm:h-11"
          disabled={!canSubmit}
        >
          {isPending ? "Deleting..." : "Delete organization"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function BillingLink() {
  return (
    <Link
      to="/settings/billing"
      className="rounded-sm underline underline-offset-4 outline-hidden focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      Billing
    </Link>
  );
}

function SubscriptionNotice({ cancelAt }: { cancelAt: string | null }) {
  return (
    <p className="text-sm">
      {cancelAt ? (
        <>
          The subscription ends on{" "}
          {new Date(cancelAt).toLocaleDateString(undefined, {
            dateStyle: "medium",
          })}
          . You can delete the organization after that. See <BillingLink />.
        </>
      ) : (
        <>
          The organization still has a subscription. Cancel it in{" "}
          <BillingLink /> first, and delete the organization once it has ended.
        </>
      )}
    </p>
  );
}
