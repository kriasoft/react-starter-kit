import {
  getOrganizationSlugError,
  MAX_ORGANIZATION_NAME_LENGTH,
} from "@repo/core";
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
import { Link, useParams } from "@tanstack/react-router";
import { type RefObject, useEffect, useId, useRef, useState } from "react";

import { authConfig } from "#lib/auth-config";
import { matchesName } from "#lib/organization-names";
import { useBillingQuery } from "#lib/queries/billing";
import {
  getSlugErrorMessage,
  isLiveSubscriptionError,
  useDeleteOrganization,
  useOrganization,
  useOrganizationLabel,
  useUpdateOrganization,
} from "#lib/queries/organization";
import type { TenantScope } from "#lib/queries/session";

import { OrganizationSlugField } from "./organization-slug-field";

export function OrganizationNameCard({
  scope,
  canRename,
}: {
  scope: TenantScope;
  canRename: boolean;
}) {
  const id = useId();
  const organization = useOrganization(scope);
  const rename = useUpdateOrganization(scope);
  // Follows the name until edited
  const [draft, setDraft] = useState<string>();
  const name = organization?.name ?? "";
  const isLocked = rename.isPending;
  // Saving an untouched name could undo a rename this page has not loaded yet
  const canSave = !isLocked && (draft ?? name).trim() !== name;
  const submitted =
    rename.variables && "name" in rename.variables
      ? rename.variables.name
      : undefined;
  // By name, not by `isSuccess`: a lost response can hide a success, and the
  // message has to go once somebody else renames it.
  const isSaved = !isLocked && submitted === name;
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
              rename.mutate({ name: (draft ?? name).trim() });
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

export function OrganizationSlugCard({
  scope,
  canChange,
}: {
  scope: TenantScope;
  canChange: boolean;
}) {
  const organization = useOrganization(scope);
  const update = useUpdateOrganization(scope);
  // Follows the slug until edited
  const [draft, setDraft] = useState<string>();
  const slug = organization?.slug ?? "";
  const submitted =
    update.variables && "slug" in update.variables
      ? update.variables.slug
      : undefined;
  const slugError = getSlugErrorMessage(update.error, submitted);
  // Saving an untouched URL could undo a change this page has not loaded yet
  const canSave = !update.isPending && (draft ?? slug) !== slug;
  // By slug, for the same reasons as the name
  const isSaved = !update.isPending && submitted === slug;
  // As for the name
  if ((update.isSuccess || isSaved) && draft !== undefined) setDraft(undefined);

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>URL</h2>
        </CardTitle>
        <CardDescription>
          {canChange
            ? "The address of the organization’s pages. If you change it, links and bookmarks to them stop working, and another organization can take the old address."
            : "Only owners and admins can change it."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {slug && getOrganizationSlugError(slug) && (
          <p className="text-sm text-destructive">
            This URL is not allowed any more, so some pages do not open.{" "}
            {canChange
              ? "Choose another."
              : "Ask an owner or admin to change it."}
          </p>
        )}
        {canChange ? (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!canSave) return;
              update.mutate({ slug: draft ?? slug });
            }}
          >
            <OrganizationSlugField
              value={draft ?? slug}
              onChange={(value) => {
                setDraft(value);
                update.reset(); // The result was for the old draft
              }}
              submitted={submitted}
              error={slugError}
              readOnly={update.isPending}
            />
            <Button
              type="submit"
              size="lg"
              // Full width below md, like the name's, and its own width above
              className="max-sm:h-11 md:justify-self-start aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
              aria-disabled={!canSave} // Keeps the focus, unlike `disabled`
            >
              {update.isPending ? "Saving..." : "Save URL"}
            </Button>
          </form>
        ) : (
          <p className="text-sm font-medium wrap-anywhere">
            {window.location.host}/{slug}
          </p>
        )}
        {update.error && !slugError && draft !== undefined && (
          <p role="alert" className="text-sm text-destructive">
            {update.error.message || authConfig.errors.genericError}
          </p>
        )}
        {/* Mounted before the message, or the first one is not announced */}
        <output
          className={isSaved ? "text-sm text-muted-foreground" : "sr-only"}
        >
          {isSaved && "URL saved."}
        </output>
      </CardContent>
    </Card>
  );
}

export function DeleteOrganizationCard({ scope }: { scope: TenantScope }) {
  const organization = useOrganization(scope);
  const label = useOrganizationLabel(scope);
  const billing = useBillingQuery(scope);
  const deletion = useDeleteOrganization(scope);
  const [isOpen, setIsOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  if (!organization) return null;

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
            <Button variant="destructive" size="lg" className="max-sm:h-11">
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
              name={organization.name}
              contentRef={contentRef}
              isLocked={deletion.isPending || deletion.isSuccess}
              isPending={deletion.isPending}
              error={deletion.error}
              onSubmit={() => {
                if (!isOpen) return; // Enter, while animating out
                deletion.mutate();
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
  const { organizationSlug } = useParams({ from: "/(app)/$organizationSlug" });

  return (
    <Link
      to="/$organizationSlug/settings/billing"
      params={{ organizationSlug }}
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
