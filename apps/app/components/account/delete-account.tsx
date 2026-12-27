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
} from "@repo/ui";
import { Link, useLocation } from "@tanstack/react-router";
import { Trash2 } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { DeleteForm } from "#components/delete-form";
import { SignOutAlert } from "#components/sign-out-alert";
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
import { useBillingQuery } from "#lib/queries/billing";
import {
  isLiveSubscriptionError,
  useOrganizationsQuery,
} from "#lib/queries/organization";
import { useSignOut } from "#lib/queries/session";

const linkStyles =
  "rounded-sm underline underline-offset-4 outline-hidden focus-visible:ring-[3px] focus-visible:ring-ring/50";

export function DeleteAccountCard({ user }: { user: User }) {
  return (
    <Card className="border-destructive/50">
      <CardHeader>
        <div className="flex items-center gap-2">
          <Trash2 className="size-5" />
          <CardTitle>
            <h2>Delete account</h2>
          </CardTitle>
        </div>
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
  const isDeleting = deletion.isPending || deletion.isSuccess;
  const { data: organizations = [] } = useOrganizationsQuery(user.id);
  const isSignInTooOld = isSignInTooOldError(deletion.error);
  // Not an earlier answer after a failure, which can be outdated
  const found = preview.isSuccess ? preview.data : undefined;
  const isBlocked = !isSignInTooOld && !!found && found.blocking.length > 0;
  const hasFailed = preview.isError && !preview.isFetching;
  // To tell apart equal names. The preview can be newer than the list
  const all = [
    ...organizations,
    ...(found?.blocking ?? []),
    ...(found?.deletable ?? []),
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
        <DialogHeader>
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
              You are the only owner of{" "}
              {found.blocking.length === 1
                ? "an organization"
                : "organizations"}{" "}
              that others belong to. Make someone else an owner, or delete the
              organization.
            </DialogDescription>
          ) : found ? (
            <DialogDescription>
              This deletes your profile, passkeys, and the invitations you sent
              or received.
              {found.hasShared &&
                " Organizations with other members stay, without you."}{" "}
              It cannot be undone.
            </DialogDescription>
          ) : hasFailed ? (
            <DialogDescription
              key="error"
              role="alert"
              className="text-destructive"
            >
              Couldn’t check your organizations.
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
              <BlockingOrganizations organizations={found.blocking} all={all} />
            )}
            <DialogFooter>{closeButton}</DialogFooter>
          </>
        ) : (
          <>
            {found.deletable.length > 0 && (
              <div className="grid gap-1.5 text-sm">
                <p>
                  {found.deletable.length === 1
                    ? "Nobody else belongs to this organization, so it is deleted too, with all its data:"
                    : "Nobody else belongs to these organizations, so they are deleted too, with all their data:"}
                </p>
                <ul className="list-disc pl-5 font-medium wrap-anywhere">
                  {found.deletable.map((organization) => (
                    <li key={organization.id}>
                      {getOrganizationLabel(organization, all)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <DeleteForm
              // Asks again when a refetch changes what is about to be deleted
              key={found.deletable.map(({ id }) => id).join()}
              name={user.email}
              submitLabel="Delete account"
              contentRef={contentRef}
              isPending={isDeleting}
              error={
                deletion.error && (
                  <DeletionError
                    userId={user.id}
                    error={deletion.error}
                    organizations={found.deletable}
                    all={all}
                  />
                )
              }
              onSubmit={() => {
                if (!isOpen) return; // Enter, while animating out
                deletion.mutate(found.deletable.map(({ id }) => id));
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

function BlockingOrganizations({
  organizations,
  all,
}: {
  organizations: Organization[];
  all: Organization[];
}) {
  return (
    <ul className="divide-y border-y text-sm">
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
  );
}

function DeletionError({
  userId,
  error,
  organizations,
  all,
}: {
  userId: string;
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
    <LiveSubscriptionError
      userId={userId}
      organization={organization}
      label={getOrganizationLabel(organization, all)}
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
    subscription.cancelAt &&
    new Date(subscription.cancelAt);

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
      {endsAt && endsAt.getTime() > billing.dataUpdatedAt ? (
        <>
          It is already set to end on{" "}
          {endsAt.toLocaleDateString(undefined, { dateStyle: "medium" })}, and
          its plan stays until then. Come back after that to delete your
          account, or add another owner in {membersLink}. See {billingLink}.
        </>
      ) : (
        // Not yet while the first answer is on its way, or this would tell people to
        // cancel again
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
