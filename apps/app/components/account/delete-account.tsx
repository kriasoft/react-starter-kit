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
} from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useRef, useState } from "react";

import { SignInAgain } from "#components/auth";
import { DeleteForm } from "#components/delete-form";
import type { User } from "#lib/auth";
import { authConfig } from "#lib/auth-config";
import {
  getOrganizationLabel,
  type Organization,
} from "#lib/organization-names";
import {
  isSignInTooOldError,
  useDeleteAccount,
  useDeletionPreviewQuery,
} from "#lib/queries/account";
import {
  isLiveSubscriptionError,
  useOrganizationsQuery,
} from "#lib/queries/organization";

const linkStyles =
  "rounded-sm underline underline-offset-4 outline-hidden focus-visible:ring-[3px] focus-visible:ring-ring/50";

export function DeleteAccountCard({ user }: { user: User }) {
  return (
    <Card className="border-destructive/50">
      <CardHeader>
        <CardTitle>
          <h2>Delete account</h2>
        </CardTitle>
        <CardDescription>
          Permanently deletes your account, and the organizations that only you
          belong to.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <DeleteAccountDialog user={user}>
          <Button variant="destructive" size="lg" className="max-sm:h-11">
            Delete account
          </Button>
        </DeleteAccountDialog>
      </CardContent>
    </Card>
  );
}

/** `children` is the button that opens it. The API decides, see ADR-0025. */
export function DeleteAccountDialog({
  user,
  children,
}: {
  user: User;
  children: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const preview = useDeletionPreviewQuery(user.id, { enabled: isOpen });
  const deletion = useDeleteAccount(user.id);
  const { data: organizations = [] } = useOrganizationsQuery(user.id);
  // To tell apart equal names. The preview can be newer than the list
  const all = [
    ...organizations,
    ...(preview.data?.blocking ?? []),
    ...(preview.data?.deletable ?? []),
  ];

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (deletion.isPending) return;
        if (open) deletion.reset();
        setIsOpen(open);
      }}
    >
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent
        ref={contentRef}
        className="max-h-[calc(100dvh-2rem)] scroll-py-6 overflow-y-auto sm:max-w-md"
        // While the list loads, "Close" would be the first to focus and keep it
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          contentRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Delete your account?</DialogTitle>
          <DialogDescription>
            Your profile and passkeys are deleted, and so are the invitations
            you sent or received. Organizations with other members stay, without
            you. This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        {isSignInTooOldError(deletion.error) ? (
          <>
            <p role="alert" className="text-sm text-destructive">
              You logged in more than a day ago. To delete your account, log in
              again first.
            </p>
            <SignInAgain label="Log in again" />
          </>
        ) : preview.isError ? (
          // Also with an earlier list, which can be outdated
          <div className="flex items-center gap-3 text-sm">
            <p role="alert" className="flex-1 text-destructive">
              Couldn’t check your organizations.
            </p>
            <Button
              variant="outline"
              className="max-sm:h-11"
              onClick={() => void preview.refetch()}
            >
              Retry
            </Button>
          </div>
        ) : !preview.data ? (
          <p className="text-sm text-muted-foreground">Loading...</p>
        ) : preview.data.blocking.length > 0 ? (
          <BlockingOrganizations
            organizations={preview.data.blocking}
            all={all}
          />
        ) : (
          <>
            {preview.data.deletable.length > 0 && (
              <div className="grid gap-1.5 text-sm">
                <p>
                  {preview.data.deletable.length === 1
                    ? "Nobody else belongs to this organization, so it is deleted too, with all its data:"
                    : "Nobody else belongs to these organizations, so they are deleted too, with all their data:"}
                </p>
                <ul className="list-disc pl-5 font-medium wrap-anywhere">
                  {preview.data.deletable.map((organization) => (
                    <li key={organization.id}>
                      {getOrganizationLabel(organization, all)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <DeleteForm
              // Asks again when a refetch changes what is about to be deleted
              key={preview.data.deletable.map(({ id }) => id).join()}
              name={user.email}
              submitLabel="Delete account"
              contentRef={contentRef}
              isLocked={deletion.isPending || deletion.isSuccess}
              isPending={deletion.isPending}
              error={
                deletion.error && (
                  <DeletionError
                    error={deletion.error}
                    organizations={preview.data.deletable}
                    all={all}
                  />
                )
              }
              onSubmit={() => {
                if (!isOpen) return; // Enter, while animating out
                deletion.mutate(preview.data.deletable.map(({ id }) => id));
              }}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function BlockingOrganizations({
  organizations,
  all,
}: {
  organizations: Organization[];
  all: Organization[];
}) {
  return (
    <div className="grid gap-3 text-sm">
      <p role="alert">
        Not possible yet: you are the only owner of{" "}
        {organizations.length === 1 ? "an organization" : "organizations"} that
        others belong to. Make someone else an owner, or delete the
        organization.
      </p>
      <ul className="divide-y border-y">
        {organizations.map((organization) => {
          const label = getOrganizationLabel(organization, all);
          const params = { organizationSlug: organization.slug };
          return (
            <li key={organization.id} className="grid gap-1 py-3">
              <p className="font-medium wrap-anywhere">{label}</p>
              <p className="flex flex-wrap gap-x-4 gap-y-2">
                <Link
                  to="/$organizationSlug/settings/members"
                  params={params}
                  className={linkStyles}
                  aria-label={`Choose another owner of ${label}`}
                >
                  Choose another owner
                </Link>
                <Link
                  to="/$organizationSlug/settings/general"
                  params={params}
                  className={linkStyles}
                  aria-label={`Delete organization ${label}`}
                >
                  Delete organization
                </Link>
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function DeletionError({
  error,
  organizations,
  all,
}: {
  error: Error;
  organizations: Organization[];
  all: Organization[];
}) {
  // The API adds the organization that Stripe has a subscription for
  const organization =
    isLiveSubscriptionError(error) &&
    "organizationId" in error &&
    organizations.find(({ id }) => id === error.organizationId);
  if (!organization) return error.message || authConfig.errors.genericError;

  return (
    <>
      Not deleted: Stripe still has a subscription for{" "}
      {getOrganizationLabel(organization, all)}, which has to end first. You can
      cancel it in{" "}
      <Link
        to="/$organizationSlug/settings/billing"
        params={{ organizationSlug: organization.slug }}
        className={linkStyles}
      >
        Billing
      </Link>
      , or give the organization to someone else.
    </>
  );
}
