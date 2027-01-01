import type { MessageDescriptor } from "@lingui/core";
import { msg, plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from "@repo/ui";
import { Link, useParams } from "@tanstack/react-router";
import { useCallback, useId, useRef, useState } from "react";

import { SignInAgain } from "#components/auth";
import type { User } from "#lib/auth";
import { getUiMessage } from "#lib/error-messages";
import { getErrorStatus } from "#lib/errors";
import { formatDate } from "#lib/format-date";
import { translate } from "#lib/i18n";
import { useMemberLimit } from "#lib/queries/billing";
import {
  useCancelInvitation,
  useInviteMember,
  usePendingInvitationsQuery,
} from "#lib/queries/invitation";
import {
  useMembersQuery,
  useOrganizationLabel,
} from "#lib/queries/organization";

/** Invites people, and lists who has not answered yet. Only for owners and admins. */
export function Invitations({
  user,
  organizationId,
}: {
  user: User;
  organizationId: string;
}) {
  const { t, i18n } = useLingui();
  const { organizationSlug } = useParams({ from: "/(app)/$organizationSlug" });
  const scope = { userId: user.id, organizationId };
  const { data, error } = usePendingInvitationsQuery(scope);
  const invite = useInviteMember(scope);
  const cancel = useCancelInvitation(scope);
  const { limit, isPending: isLimitPending } = useMemberLimit(scope);
  const {
    data: roster,
    isPending: isRosterPending,
    failureCount: rosterFailureCount,
    isError: isRosterError,
  } = useMembersQuery(scope);
  const organizationLabel = useOrganizationLabel(scope);
  const [email, setEmail] = useState("");
  const [announcement, setAnnouncement] = useState<MessageDescriptor>();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const id = useId();

  // The form and some Resend buttons go with the last place, which someone else can
  // take too, the notice goes once there is room, and Cancel goes with its row. The
  // cleanup runs before the element is gone. Stable, or it would run after every render.
  const focusHeadingOnRemoval = useCallback((element: HTMLElement | null) => {
    return () => {
      if (element?.contains(document.activeElement))
        headingRef.current?.focus();
    };
  }, []);

  // The member list explains lost access.
  if (roster === null) return null;
  // Before the loaded data, which outlives a failed refetch: the user may have lost
  // access since, or canceled what it still shows.
  if (error) {
    // Usually lost access, which the member list is about to explain.
    if (getErrorStatus(error) === 403) return null;
    const message = translate(i18n, getUiMessage(error));
    return (
      <p role="alert" className="text-sm text-destructive">
        {t`Could not load invitations: ${message}`}
      </p>
    );
  }
  if (!data?.canManage) return null;
  // Or a full organization would show the form until the numbers arrive. A failure
  // counts as an answer, even before the retries: the form shows, and the API
  // decides. Without a limit, there is nothing to wait for.
  const isWaitingForRoster =
    limit !== undefined && isRosterPending && rosterFailureCount === 0;
  if (isLimitPending || isWaitingForRoster) return null;

  // The same count as the API's, which decides: members and usable invitations each
  // hold a place. Undefined when no limit applies, and after a failed refresh, whose
  // cached counts could hide the form although a member was removed.
  const reserved = data.invitations.filter((row) => row.isUsable).length;
  const usage: Usage | undefined =
    limit === undefined || !roster || isRosterError
      ? undefined
      : {
          limit,
          members: roster.total,
          reserved,
          placesLeft: limit - roster.total - reserved, // Negative over the limit
        };
  const isFull = usage !== undefined && usage.placesLeft <= 0;

  const { email: userEmail, emailVerified: canInvite } = user;

  // Shown with `aria-disabled`, because `disabled` would drop the focus.
  const isBusy = invite.isPending || cancel.isPending;
  const pendingEmail = invite.isPending ? invite.variables.email : undefined;
  const isInviting = invite.isPending && !invite.variables.resend;
  // An error of a row must not be read out as one of the form's field.
  const formError = invite.variables?.resend ? null : invite.error;
  const rowError = invite.variables?.resend ? invite.error : cancel.error;

  const rowAlert = rowError && (
    <p role="alert" className="text-sm wrap-anywhere text-destructive">
      {translate(i18n, getUiMessage(rowError))}
    </p>
  );

  function start() {
    if (isBusy) return false;
    invite.reset();
    cancel.reset();
    setAnnouncement(undefined);
    return true;
  }

  function send(recipient: string, resend: boolean) {
    if (!start()) return;
    invite.mutate(
      { email: recipient, resend },
      {
        onSuccess: () => {
          // A resend also settles a draft refused as already invited.
          if (normalizeEmail(email) === recipient) setEmail("");
          // Does not say "sent": the API reports success even when delivery
          // fails, or is skipped in local development.
          setAnnouncement(
            resend
              ? msg`Invitation to ${recipient} renewed. If no email arrives, try again later.`
              : msg`${recipient} is invited. If no email arrives, resend the invitation.`,
          );
        },
      },
    );
  }

  function cancelInvitation(invitation: { id: string; email: string }) {
    if (!start()) return;
    const recipient = invitation.email;
    cancel.mutate(invitation, {
      onSuccess: () =>
        setAnnouncement(msg`Invitation to ${recipient} canceled.`),
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 ref={headingRef} tabIndex={-1} className="outline-none">
            <Trans>Invitations</Trans>
          </h2>
        </CardTitle>
        {/* Names the organization, because the page heading can be out of view */}
        <CardDescription id={`${id}-description`} className="wrap-anywhere">
          {!canInvite ? (
            <Trans>
              Verify your email address to invite people: log in again with a
              code sent to {userEmail}.
            </Trans>
          ) : isFull ? (
            t`${organizationLabel} has no free places.`
          ) : (
            <>
              {t`Invite people to ${organizationLabel} as members.`}
              {usage && ` ${t(placesLeftMessage(usage))}`}
            </>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="gap-4">
        {canInvite && !isFull && (
          <form
            ref={focusHeadingOnRemoval}
            className="@container grid gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              const recipient = normalizeEmail(email);
              if (recipient) send(recipient, false);
            }}
          >
            <Label htmlFor={`${id}-email`}>
              <Trans>Email address</Trans>
            </Label>
            <div className="flex flex-col gap-2 @md:flex-row">
              <Input
                id={`${id}-email`}
                type="email"
                className="h-11 sm:h-10"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (formError) invite.reset(); // It was about the old address
                }}
                readOnly={isBusy}
                placeholder="jane@example.com"
                autoComplete="off"
                required
                // Not for a failure that another address would not fix
                aria-invalid={getErrorStatus(formError) === 400}
                aria-describedby={
                  formError
                    ? `${id}-description ${id}-error`
                    : `${id}-description`
                }
              />
              <Button
                type="submit"
                size="lg"
                className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                aria-disabled={isBusy}
              >
                {isInviting ? t`Inviting...` : t`Invite`}
              </Button>
            </div>
          </form>
        )}
        {!canInvite && <SignInAgain label={t`Log in again`} />}

        {/* Outside the form, which is gone if the refusal was for the last place. */}
        {formError && (
          <p
            id={`${id}-error`}
            role="alert"
            className="text-sm wrap-anywhere text-destructive"
          >
            {translate(i18n, getUiMessage(formError))}
          </p>
        )}
        {/* The refused action can have emptied the list. */}
        {data.invitations.length === 0 && rowAlert}
        {/* Always mounted, or its first message is not announced. */}
        <output
          className={
            announcement
              ? "block text-sm wrap-anywhere text-muted-foreground"
              : "sr-only"
          }
        >
          {announcement && t(announcement)}
        </output>
        {/* After the messages, or an invite that took the last place would look refused */}
        {canInvite && isFull && (
          <div
            ref={focusHeadingOnRemoval}
            className="flex flex-col items-start gap-3 text-sm"
          >
            <p>
              {t(fullPlanMessage(usage, data.invitations.length))}{" "}
              <Trans>
                You can invite people once there’s a free place on your plan.
              </Trans>
            </p>
            <Button
              asChild
              variant="outline"
              size="lg"
              className="max-md:w-full max-sm:h-11"
            >
              <Link
                to="/$organizationSlug/settings/billing"
                params={{ organizationSlug }}
              >
                <Trans>Go to billing</Trans>
              </Link>
            </Button>
          </div>
        )}

        {data.invitations.length > 0 && (
          <section className="border-t pt-4">
            <h3
              id={`${id}-pending`}
              className="mb-2 text-sm font-medium text-muted-foreground"
            >
              <Trans>Pending invitations</Trans>
            </h3>
            {rowAlert}
            <ul
              role="list"
              className="divide-y"
              aria-labelledby={`${id}-pending`}
            >
              {data.invitations.map((invitation) => {
                const recipient = invitation.email;
                const expiryDate = formatDate(i18n, invitation.expiresAt);
                const isResending =
                  pendingEmail === invitation.email && !isInviting;
                const isCanceling =
                  cancel.isPending && cancel.variables.id === invitation.id;
                // Its own place is not needed twice, so a full organization can
                // still resend, but not renew an invitation that holds none.
                const canResend =
                  canInvite &&
                  (!usage ||
                    usage.placesLeft + (invitation.isUsable ? 1 : 0) > 0);
                return (
                  <li
                    // Unique among pending ones. Resending can replace the row, and
                    // must not take the focus with it.
                    key={invitation.email}
                    className="flex flex-wrap items-center gap-2 py-3"
                  >
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="text-sm font-medium wrap-anywhere">
                        {invitation.email}
                      </p>
                      {invitation.isUsable ? (
                        <p className="text-xs text-muted-foreground">
                          <Trans>Expires on {expiryDate}</Trans>
                        </p>
                      ) : (
                        <p className="text-xs text-destructive">
                          {canResend
                            ? t`The link no longer works. Resend the invitation to renew it.`
                            : canInvite
                              ? t`The link no longer works. You can renew it once there’s a free place on your plan.`
                              : t`The link no longer works.`}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {canResend && (
                        <Button
                          ref={focusHeadingOnRemoval}
                          variant="outline"
                          className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                          aria-label={
                            isResending
                              ? t`Resend invitation to ${recipient} (resending)`
                              : t`Resend invitation to ${recipient}`
                          }
                          aria-disabled={isBusy}
                          onClick={() => send(invitation.email, true)}
                        >
                          {/* Same text while busy: a longer one moves the buttons */}
                          <Trans>Resend</Trans>
                        </Button>
                      )}
                      <Button
                        ref={focusHeadingOnRemoval}
                        // Alone, a ghost button would look indented on mobile
                        variant={canResend ? "ghost" : "outline"}
                        className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                        aria-label={
                          isCanceling
                            ? t`Cancel invitation to ${recipient} (canceling)`
                            : t`Cancel invitation to ${recipient}`
                        }
                        aria-disabled={isBusy}
                        onClick={() => cancelInvitation(invitation)}
                      >
                        <Trans context="Withdraw an invitation">Cancel</Trans>
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </CardContent>
    </Card>
  );
}

interface Usage {
  limit: number;
  members: number;
  /** Places that pending invitations hold. */
  reserved: number;
  placesLeft: number;
}

function placesLeftMessage({ limit, reserved, placesLeft }: Usage) {
  return reserved > 0
    ? msg`${placesLeft} of ${plural(limit, { one: "# place", other: "# places" })} left, counting pending invitations.`
    : msg`${placesLeft} of ${plural(limit, { one: "# place", other: "# places" })} left.`;
}

/** `listed` counts all pending invitations, also those that hold no place. */
function fullPlanMessage({ limit, members, reserved }: Usage, listed: number) {
  if (reserved === 0) {
    return msg`The plan includes ${plural(limit, { one: "# member", other: "# members" })}, and you have ${members}.`;
  }
  return reserved < listed
    ? msg`The plan includes ${plural(limit, { one: "# member", other: "# members" })}, and you have ${members}, plus ${plural(reserved, { one: "# pending invitation", other: "# pending invitations" })} with a working link.`
    : msg`The plan includes ${plural(limit, { one: "# member", other: "# members" })}, and you have ${members}, plus ${plural(reserved, { one: "# pending invitation", other: "# pending invitations" })}.`;
}

const normalizeEmail = (email: string) => email.trim().toLowerCase();
