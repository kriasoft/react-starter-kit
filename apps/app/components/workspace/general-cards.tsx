import { Trans, useLingui } from "@lingui/react/macro";
import {
  getOrganizationSlugError,
  MAX_ORGANIZATION_NAME_LENGTH,
} from "@repo/shared";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Label,
} from "@repo/ui";
import { Link, useParams } from "@tanstack/react-router";
import { type ReactNode, useId, useRef, useState } from "react";

import { DeleteForm } from "#components/delete-form";
import { authConfig } from "#lib/auth-config";
import { formatDate } from "#lib/format-date";
import { type Subscription, useBillingQuery } from "#lib/queries/billing";
import {
  useSlugErrorMessage,
  isLiveSubscriptionError,
  useDeleteOrganization,
  useOrganization,
  useOrganizationLabel,
  useUpdateOrganization,
} from "#lib/queries/organization";
import type { TenantScope } from "#lib/queries/session";

import { WorkspaceSlugField } from "./workspace-slug-field";

export function WorkspaceNameCard({
  scope,
  canRename,
}: {
  scope: TenantScope;
  canRename: boolean;
}) {
  const { t } = useLingui();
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
          <h2>
            <Trans>Name</Trans>
          </h2>
        </CardTitle>
        <CardDescription>
          {canRename
            ? t`Shown to everyone in the workspace, and in its invitations.`
            : t({
                message: "Only owners and admins can change it.",
                context: "The workspace’s name",
              })}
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
            <Label htmlFor={`${id}-name`}>
              <Trans>Workspace name</Trans>
            </Label>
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
                title={t`Enter at least one non-space character.`}
                maxLength={MAX_ORGANIZATION_NAME_LENGTH}
                autoComplete="organization"
              />
              <Button
                type="submit"
                size="lg"
                className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                aria-disabled={!canSave} // Keeps the focus, unlike `disabled`
              >
                {rename.isPending ? t`Saving...` : t`Save name`}
              </Button>
            </div>
          </form>
        ) : (
          <p className="text-sm font-medium wrap-anywhere">{name}</p>
        )}
        {rename.error && draft !== undefined && (
          <p role="alert" className="text-sm text-destructive">
            {rename.error.message || t(authConfig.errors.genericError)}
          </p>
        )}
        {/* Mounted before the message, or the first one is not announced */}
        <output
          className={isSaved ? "text-sm text-muted-foreground" : "sr-only"}
        >
          {isSaved && t`Name saved.`}
        </output>
      </CardContent>
    </Card>
  );
}

export function WorkspaceSlugCard({
  scope,
  canChange,
}: {
  scope: TenantScope;
  canChange: boolean;
}) {
  const { t } = useLingui();
  const organization = useOrganization(scope);
  const update = useUpdateOrganization(scope);
  // Follows the slug until edited
  const [draft, setDraft] = useState<string>();
  const slug = organization?.slug ?? "";
  const submitted =
    update.variables && "slug" in update.variables
      ? update.variables.slug
      : undefined;
  const slugError = useSlugErrorMessage(update.error, submitted);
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
          <h2>
            <Trans>URL</Trans>
          </h2>
        </CardTitle>
        <CardDescription>
          {canChange
            ? t`The address of the workspace’s pages. If you change it, links and bookmarks to them stop working, and another workspace can take the old address.`
            : t({
                message: "Only owners and admins can change it.",
                context: "The workspace’s URL",
              })}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {slug && getOrganizationSlugError(slug) && (
          <p className="text-sm text-destructive">
            {canChange
              ? t`This URL is not allowed any more, so some pages do not open. Choose another.`
              : t`This URL is not allowed any more, so some pages do not open. Ask an owner or admin to change it.`}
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
            <WorkspaceSlugField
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
              {update.isPending ? t`Saving...` : t`Save URL`}
            </Button>
          </form>
        ) : (
          <p className="text-sm font-medium wrap-anywhere">
            {window.location.host}/{slug}
          </p>
        )}
        {update.error && !slugError && draft !== undefined && (
          <p role="alert" className="text-sm text-destructive">
            {update.error.message || t(authConfig.errors.genericError)}
          </p>
        )}
        {/* Mounted before the message, or the first one is not announced */}
        <output
          className={isSaved ? "text-sm text-muted-foreground" : "sr-only"}
        >
          {isSaved && t`URL saved.`}
        </output>
      </CardContent>
    </Card>
  );
}

export function DeleteWorkspaceCard({ scope }: { scope: TenantScope }) {
  const { t } = useLingui();
  const organization = useOrganization(scope);
  const organizationLabel = useOrganizationLabel(scope);
  const billing = useBillingQuery(scope);
  const deletion = useDeleteOrganization(scope);
  const isDeleting = deletion.isPending || deletion.isSuccess;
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
          <h2>
            <Trans>Delete workspace</Trans>
          </h2>
        </CardTitle>
        <CardDescription className="wrap-anywhere">
          {t`Permanently deletes ${organizationLabel} for everyone in it.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-4">
        {subscription && <SubscriptionNotice subscription={subscription} />}
        <Dialog
          open={isOpen}
          onOpenChange={(open) => {
            if (isDeleting) return;
            if (open) deletion.reset();
            setIsOpen(open);
          }}
        >
          <DialogTrigger asChild>
            <Button
              variant="destructive"
              size="lg"
              className="max-md:w-full max-sm:h-11"
            >
              <Trans>Delete workspace</Trans>
            </Button>
          </DialogTrigger>
          <DialogContent
            ref={contentRef}
            className="max-h-[calc(100dvh-2rem)] scroll-py-6 overflow-y-auto sm:max-w-md"
            showCloseButton={false}
          >
            <DialogHeader className="text-left">
              <DialogTitle className="leading-snug wrap-anywhere">
                {t`Delete ${organizationLabel}?`}
              </DialogTitle>
              <DialogDescription>
                <Trans>
                  All its members lose access but keep their accounts. Its data
                  and pending invitations are deleted. This cannot be undone.
                </Trans>
              </DialogDescription>
            </DialogHeader>
            <DeleteForm
              confirmationText={organization.name}
              submitLabel={t`Delete workspace`}
              contentRef={contentRef}
              isDeleting={isDeleting}
              error={
                deletion.error &&
                (isLiveSubscriptionError(deletion.error) ? (
                  <Trans>
                    Not deleted: this workspace’s Stripe subscription must end
                    first. In <BillingLink>Billing</BillingLink>, you can cancel
                    it or see when it ends. A new subscription can take a few
                    minutes to appear there.
                  </Trans>
                ) : (
                  deletion.error.message || t(authConfig.errors.genericError)
                ))
              }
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

function BillingLink({ children }: { children: ReactNode }) {
  const { organizationSlug } = useParams({ from: "/(app)/$organizationSlug" });

  return (
    <Link
      to="/$organizationSlug/settings/billing"
      params={{ organizationSlug }}
      className="rounded-sm underline underline-offset-4 outline-hidden focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {children}
    </Link>
  );
}

function SubscriptionNotice({
  subscription: { cancelAt, endNow },
}: {
  subscription: Subscription;
}) {
  const { i18n } = useLingui();
  const endDate = cancelAt && formatDate(i18n, cancelAt);

  return (
    <p className="text-sm">
      {!endDate ? (
        <Trans>
          The workspace still has a subscription. Cancel it in{" "}
          <BillingLink>Billing</BillingLink> first, and delete the workspace
          once it has ended.
        </Trans>
      ) : endNow ? (
        <Trans>
          The subscription ends on {endDate}. You can delete the workspace after
          that, or end the subscription now in{" "}
          <BillingLink>Billing</BillingLink>.
        </Trans>
      ) : (
        <Trans>
          The subscription ends on {endDate}. You can delete the workspace after
          that. See <BillingLink>Billing</BillingLink>.
        </Trans>
      )}
    </p>
  );
}
