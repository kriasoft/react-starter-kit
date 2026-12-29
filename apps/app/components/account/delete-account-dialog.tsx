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
import { Link, useLocation } from "@tanstack/react-router";
import { type ReactNode, useRef, useState } from "react";

import { DeleteForm } from "#components/delete-form";
import { SignOutAlert } from "#components/sign-out-alert";
import type { User } from "#lib/auth";
import { authConfig } from "#lib/auth-config";
import { formatDate } from "#lib/format-date";
import {
  getOrganizationLabel,
  type Organization,
} from "#lib/organization-names";
import {
  isSignInTooOldError,
  useDeleteAccount,
  useDeletionPreviewQuery,
} from "#lib/queries/account";
import { useBillingQuery } from "#lib/queries/billing";
import {
  isLiveSubscriptionError,
  useOrganizationsQuery,
} from "#lib/queries/organization";
import { useSignOut } from "#lib/queries/session";

const linkStyles =
  "rounded-sm underline underline-offset-4 outline-hidden focus-visible:ring-[3px] focus-visible:ring-ring/50";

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
  const deletion = useDeleteAccount(user.id);
  const isDeleting = deletion.isPending || deletion.isSuccess;
  const preview = useDeletionPreviewQuery(user.id, {
    // A refetch meanwhile would change the list, or fail once the account is gone
    enabled: isOpen && !isDeleting,
  });
  const { data: organizations = [] } = useOrganizationsQuery(user.id);
  const isSignInTooOld = isSignInTooOldError(deletion.error);
  // After a failed refetch, `data` is still the earlier answer
  const found = preview.isSuccess ? preview.data : undefined;
  const isBlocked = !isSignInTooOld && !!found && found.blocking.length > 0;
  const hasFailed = preview.isError && !preview.isFetching;
  // To tell apart equal names. The preview can be newer than the list
  const allOrganizations = [
    ...organizations,
    ...(found?.blocking ?? []),
    ...(found?.toDelete ?? []),
  ];
  const closeButton = (
    <DialogClose asChild>
      <Button variant="outline" size="lg" className="max-sm:h-11">
        Close
      </Button>
    </DialogClose>
  );

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (isDeleting) return;
        if (open) deletion.reset();
        setIsOpen(open);
      }}
    >
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent
        ref={contentRef}
        className="max-h-[calc(100dvh-2rem)] scroll-py-6 overflow-y-auto sm:max-w-md"
        showCloseButton={false}
        // While the list loads, "Close" would be the first to focus and keep it
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          contentRef.current?.focus();
        }}
      >
        <DialogHeader className="text-left">
          <DialogTitle className="leading-snug">
            {isBlocked
              ? "You can’t delete your account yet"
              : "Delete your account?"}
          </DialogTitle>
          {/* The alerts have a key: only a new element is announced */}
          {isSignInTooOld ? (
            <DialogDescription
              key="too-old"
              role="alert"
              className="text-destructive"
            >
              You logged in more than a day ago. Log in again to delete your
              account.
            </DialogDescription>
          ) : isBlocked ? (
            <DialogDescription key="blocked" role="alert">
              {found.blocking.length === 1
                ? "You are the only owner of a workspace that others belong to. Make someone else an owner, or delete the workspace."
                : "You are the only owner of workspaces that others belong to. For each workspace listed below, make someone else an owner or delete the workspace."}
            </DialogDescription>
          ) : found ? (
            <DialogDescription>
              This deletes your profile, passkeys, and the invitations you sent
              or received.
              {found.hasSharedOrganizations &&
                " Workspaces with other members stay, without you."}{" "}
              It cannot be undone.
            </DialogDescription>
          ) : hasFailed ? (
            <DialogDescription
              key="error"
              role="alert"
              className="text-destructive"
            >
              Couldn’t check your workspaces.
            </DialogDescription>
          ) : (
            <DialogDescription key="loading">Loading...</DialogDescription>
          )}
        </DialogHeader>
        {isSignInTooOld ? (
          <LogInAgainFooter>{closeButton}</LogInAgainFooter>
        ) : hasFailed ? (
          <DialogFooter>
            {closeButton}
            <Button
              size="lg"
              className="max-sm:h-11"
              onClick={() => void preview.refetch()}
            >
              Retry
            </Button>
          </DialogFooter>
        ) : !found || isBlocked ? (
          <>
            {isBlocked && (
              <BlockingWorkspaces
                organizations={found.blocking}
                allOrganizations={allOrganizations}
              />
            )}
            <DialogFooter>{closeButton}</DialogFooter>
          </>
        ) : (
          <>
            {found.toDelete.length > 0 && (
              <div className="grid gap-1.5 text-sm">
                <p>
                  {found.toDelete.length === 1
                    ? "Nobody else belongs to this workspace, so it is deleted too, with all its data:"
                    : "Nobody else belongs to these workspaces, so they are deleted too, with all their data:"}
                </p>
                <ul className="list-disc pl-5 font-medium wrap-anywhere">
                  {found.toDelete.map((organization) => (
                    <li key={organization.id}>
                      {getOrganizationLabel(organization, allOrganizations)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <DeleteForm
              // Asks again when a refetch changes what is about to be deleted
              key={found.toDelete.map(({ id }) => id).join()}
              confirmationText={user.email}
              submitLabel="Delete account"
              contentRef={contentRef}
              isDeleting={isDeleting}
              error={
                deletion.error && (
                  <DeletionError
                    userId={user.id}
                    error={deletion.error}
                    organizations={found.toDelete}
                    allOrganizations={allOrganizations}
                  />
                )
              }
              onSubmit={() => {
                if (!isOpen) return; // Enter, while animating out
                deletion.mutate(found.toDelete.map(({ id }) => id));
              }}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function LogInAgainFooter({ children }: { children: ReactNode }) {
  const { href } = useLocation();
  const signOut = useSignOut();

  return (
    <>
      {signOut.error && <SignOutAlert error={signOut.error} />}
      <DialogFooter>
        {children}
        <Button
          size="lg"
          className="max-sm:h-11 aria-disabled:opacity-50"
          aria-disabled={signOut.isPending} // Keeps the focus, unlike `disabled`
          onClick={() => {
            if (!signOut.isPending) signOut.mutate({ returnTo: href });
          }}
        >
          {signOut.isPending ? "Signing out..." : "Log in again"}
        </Button>
      </DialogFooter>
    </>
  );
}

function BlockingWorkspaces({
  organizations,
  allOrganizations,
}: {
  organizations: Organization[];
  allOrganizations: Organization[];
}) {
  return (
    <ul className="divide-y border-y text-sm">
      {organizations.map((organization) => {
        const label = getOrganizationLabel(organization, allOrganizations);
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
                aria-label={`Delete workspace ${label}`}
              >
                Delete workspace
              </Link>
            </p>
          </li>
        );
      })}
    </ul>
  );
}

function DeletionError({
  userId,
  error,
  organizations,
  allOrganizations,
}: {
  userId: string;
  error: Error;
  organizations: Organization[];
  allOrganizations: Organization[];
}) {
  // The API adds the organization that Stripe has a subscription for
  const organization =
    isLiveSubscriptionError(error) &&
    "organizationId" in error &&
    organizations.find(({ id }) => id === error.organizationId);
  if (!organization) return error.message || authConfig.errors.genericError;

  return (
    <LiveSubscriptionError
      userId={userId}
      organization={organization}
      label={getOrganizationLabel(organization, allOrganizations)}
    />
  );
}

function LiveSubscriptionError({
  userId,
  organization,
  label,
}: {
  userId: string;
  organization: Organization;
  label: string;
}) {
  const billing = useBillingQuery({ userId, organizationId: organization.id });
  // Not from the cache: renewal can have been resumed since
  const subscription =
    billing.isSuccess &&
    billing.isFetchedAfterMount &&
    billing.data.enabled &&
    billing.data.subscription;
  // With any other status, the plan can be lost before that date
  const endsAt =
    subscription &&
    (subscription.status === "active" || subscription.status === "trialing") &&
    subscription.cancelAt;

  const params = { organizationSlug: organization.slug };
  const billingLink = (
    <Link
      to="/$organizationSlug/settings/billing"
      params={params}
      className={linkStyles}
    >
      Billing
    </Link>
  );
  const membersLink = (
    <Link
      to="/$organizationSlug/settings/members"
      params={params}
      className={linkStyles}
    >
      Members
    </Link>
  );

  return (
    <>
      Not deleted: the subscription of {label} has to end first.{" "}
      {/* A date in the past means that the row is outdated: Stripe has just refused */}
      {endsAt && new Date(endsAt).getTime() > billing.dataUpdatedAt ? (
        <>
          It is already set to end on {formatDate(endsAt)}, and its plan stays
          until then. Come back after that to delete your account,{" "}
          {subscription.endNow ? (
            <>
              end the subscription now in {billingLink}, or add another owner in{" "}
              {membersLink}.
            </>
          ) : (
            <>
              or add another owner in {membersLink}. See {billingLink}.
            </>
          )}
        </>
      ) : (
        // Not before the first answer: they may have canceled already
        (billing.isFetchedAfterMount || billing.failureCount > 0) && (
          <>
            You can cancel it or see its end date in {billingLink}, or add
            another owner in {membersLink}.
          </>
        )
      )}
    </>
  );
}
