import { msg } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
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
import { getUiMessage } from "#lib/error-messages";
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
  const { t } = useLingui();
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
  // After a failed refetch, `data` is still the earlier answer. Once submitted, it
  // stays, with the form and its error: the API refuses if the list has changed.
  const found =
    preview.isSuccess || !deletion.isIdle ? preview.data : undefined;
  const blockingCount = found?.blocking.length ?? 0;
  const toDeleteCount = found?.toDelete.length ?? 0;
  const isBlocked = !isSignInTooOld && !!found && blockingCount > 0;
  const hasFailed = !found && preview.isError && !preview.isFetching;
  // To tell apart equal names. The preview can be newer than the list
  const allOrganizations = [
    ...organizations,
    ...(found?.blocking ?? []),
    ...(found?.toDelete ?? []),
  ];
  const closeButton = (
    <DialogClose asChild>
      <Button variant="outline" size="lg" className="max-sm:h-11">
        <Trans>Close</Trans>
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
        className="max-h-[calc(100dvh-2rem)] scroll-py-6 overflow-y-auto"
        showCloseButton={false}
        // While the list loads, "Close" would be the first to focus and keep it
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          contentRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="leading-snug">
            {isBlocked ? (
              <Trans>You can’t delete your account yet</Trans>
            ) : (
              <Trans>Delete your account?</Trans>
            )}
          </DialogTitle>
          {/* The alerts have a key: only a new element is announced */}
          {isSignInTooOld ? (
            <DialogDescription
              key="too-old"
              role="alert"
              className="text-destructive"
            >
              <Trans>
                You logged in more than a day ago. Log in again to delete your
                account.
              </Trans>
            </DialogDescription>
          ) : isBlocked ? (
            <DialogDescription key="blocked" role="alert">
              <Plural
                value={blockingCount}
                _1="You are the only owner of a workspace that others belong to. Make someone else an owner, or delete the workspace."
                other="You are the only owner of workspaces that others belong to. For each workspace listed below, make someone else an owner or delete the workspace."
              />
            </DialogDescription>
          ) : found ? (
            <DialogDescription>
              {found.hasSharedOrganizations ? (
                <Trans>
                  This deletes your profile, passkeys, and the invitations you
                  sent or received. Workspaces with other members stay, without
                  you. It cannot be undone.
                </Trans>
              ) : (
                <Trans>
                  This deletes your profile, passkeys, and the invitations you
                  sent or received. It cannot be undone.
                </Trans>
              )}
            </DialogDescription>
          ) : hasFailed ? (
            <DialogDescription
              key="error"
              role="alert"
              className="text-destructive"
            >
              <Trans>Couldn’t check your workspaces.</Trans>
            </DialogDescription>
          ) : (
            <DialogDescription key="loading">
              <Trans>Loading...</Trans>
            </DialogDescription>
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
              <Trans>Retry</Trans>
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
            {toDeleteCount > 0 && (
              <div className="grid gap-1.5 text-sm">
                <p>
                  <Plural
                    value={toDeleteCount}
                    _1="Nobody else belongs to this workspace, so it is deleted too, with all its data:"
                    other="Nobody else belongs to these workspaces, so they are deleted too, with all their data:"
                  />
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
              submitLabel={t`Delete account`}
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
          {signOut.isPending ? (
            <Trans>Signing out...</Trans>
          ) : (
            <Trans>Log in again</Trans>
          )}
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
  const { t } = useLingui();

  return (
    <ul className="divide-y border-y text-sm">
      {organizations.map((organization) => {
        const organizationLabel = getOrganizationLabel(
          organization,
          allOrganizations,
        );
        const params = { organizationSlug: organization.slug };
        return (
          <li key={organization.id} className="grid gap-1 py-3">
            <p className="font-medium wrap-anywhere">{organizationLabel}</p>
            <p className="flex flex-wrap gap-x-4 gap-y-2">
              <Link
                to="/$organizationSlug/settings/members"
                params={params}
                className={linkStyles}
                aria-label={t`Choose another owner of ${organizationLabel}`}
              >
                <Trans>Choose another owner</Trans>
              </Link>
              <Link
                to="/$organizationSlug/settings/general"
                params={params}
                className={linkStyles}
                aria-label={t`Delete workspace ${organizationLabel}`}
              >
                <Trans>Delete workspace</Trans>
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
  const { t } = useLingui();
  // The API adds the organization that could not be deleted
  if (!("organizationId" in error)) return t(getUiMessage(error));
  const organization = organizations.find(
    ({ id }) => id === error.organizationId,
  );
  // No longer listed: the message would seem to be about one that is
  if (!organization) {
    return t`Your workspaces have changed. Check the list and try again.`;
  }

  const organizationLabel = getOrganizationLabel(
    organization,
    allOrganizations,
  );
  if (!isLiveSubscriptionError(error)) {
    const message = t(getUiMessage(error, msg`Please try again.`));
    return t`Could not delete ${organizationLabel}. ${message}`;
  }

  return (
    <LiveSubscriptionError
      userId={userId}
      organization={organization}
      organizationLabel={organizationLabel}
    />
  );
}

function LiveSubscriptionError({
  userId,
  organization,
  organizationLabel,
}: {
  userId: string;
  organization: Organization;
  organizationLabel: string;
}) {
  const { t, i18n } = useLingui();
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

  const link = {
    params: { organizationSlug: organization.slug },
    className: linkStyles,
  };
  // A date in the past means that the row is outdated: Stripe has just refused
  const endDate =
    endsAt &&
    new Date(endsAt).getTime() > billing.dataUpdatedAt &&
    formatDate(i18n, endsAt);

  return (
    <>
      {t`Not deleted: the subscription of ${organizationLabel} has to end first.`}{" "}
      {endDate ? (
        subscription.endNow ? (
          <Trans>
            It is already set to end on {endDate}, and its plan stays until
            then. Come back after that to delete your account, end the
            subscription now in{" "}
            <Link to="/$organizationSlug/settings/billing" {...link}>
              Billing
            </Link>
            , or add another owner in{" "}
            <Link to="/$organizationSlug/settings/members" {...link}>
              Members
            </Link>
            .
          </Trans>
        ) : (
          <Trans>
            It is already set to end on {endDate}, and its plan stays until
            then. Come back after that to delete your account, or add another
            owner in{" "}
            <Link to="/$organizationSlug/settings/members" {...link}>
              Members
            </Link>
            . See{" "}
            <Link to="/$organizationSlug/settings/billing" {...link}>
              Billing
            </Link>
            .
          </Trans>
        )
      ) : (
        // Not before the first answer: they may have canceled already
        (billing.isFetchedAfterMount || billing.failureCount > 0) && (
          <Trans>
            You can cancel it or see its end date in{" "}
            <Link to="/$organizationSlug/settings/billing" {...link}>
              Billing
            </Link>
            , or add another owner in{" "}
            <Link to="/$organizationSlug/settings/members" {...link}>
              Members
            </Link>
            .
          </Trans>
        )
      )}
    </>
  );
}
