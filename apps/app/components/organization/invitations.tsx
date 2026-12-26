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
import { Link } from "@tanstack/react-router";
import { useCallback, useId, useRef, useState } from "react";

import { SignInAgain } from "#components/auth";
import type { User } from "#lib/auth";
import { getErrorStatus } from "#lib/errors";
import { formatCount } from "#lib/format-count";
import { useMemberLimit } from "#lib/queries/billing";
import {
  useCancelInvitation,
  useInviteMember,
  usePendingInvitationsQuery,
} from "#lib/queries/invitation";
import { useMembersQuery } from "#lib/queries/organization";

import { useOrganizationSwitcher } from "./organization-switcher-context";

/** Invites people, and lists who has not answered yet. Only for owners and admins. */
export function Invitations({
  user,
  organizationId,
}: {
  user: User;
  organizationId: string;
}) {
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
  const { isSwitching, labelOf, organizations } = useOrganizationSwitcher();
  // The one people are invited to, even if another tab has switched meanwhile
  const organization = organizations.find(({ id }) => id === organizationId);
  const organizationLabel = organization
    ? labelOf(organization)
    : "this organization";
  const [email, setEmail] = useState("");
  const [announcement, setAnnouncement] = useState("");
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

  // Before the loaded data, which outlives a failed refetch: the user may have lost
  // access since, or canceled what it still shows.
  if (error) {
    // The member list explains a 403.
    return getErrorStatus(error) === 403 ? null : (
      <p role="alert" className="text-sm text-destructive">
        Could not load invitations: {error.message}
      </p>
    );
  }
  if (!data?.canManage) return null;
  // Or a full organization would show the form until the numbers arrive. A failure
  // counts as an answer, even before the retries: the form shows, and the API
  // decides. Without a limit, the roster does not matter.
  const isCounting =
    limit !== undefined && isRosterPending && rosterFailureCount === 0;
  if (isLimitPending || isCounting) return null;

  // The same count as the API's, which decides: members and usable invitations each
  // hold a place. Undefined when no limit applies, and after a failed refresh, whose
  // cached counts could hide the form although a member was removed.
  const reserved = data.invitations.filter((row) => row.isUsable).length;
  const usage =
    limit === undefined || !roster || isRosterError
      ? undefined
      : {
          limit,
          members: roster.total,
          reserved,
          free: limit - roster.total - reserved,
        };
  const isFull = usage !== undefined && usage.free <= 0;

  const canInvite = user.emailVerified && !user.isAnonymous;

  // Shown with `aria-disabled`, because `disabled` would drop the focus.
  const isBusy = invite.isPending || cancel.isPending;
  const pendingEmail = invite.isPending ? invite.variables.email : undefined;
  const isInviting = invite.isPending && !invite.variables.resend;
  // An error of a row must not be read out as one of the form's field.
  const formError = invite.variables?.resend ? null : invite.error;
  const rowError = invite.variables?.resend ? invite.error : cancel.error;

  const rowAlert = rowError && (
    <p role="alert" className="text-sm wrap-anywhere text-destructive">
      {rowError.message || "Something went wrong."}
    </p>
  );

  function start() {
    if (isBusy || isSwitching) return false;
    invite.reset();
    cancel.reset();
    setAnnouncement("");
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
              ? `Invitation to ${recipient} renewed. If no email arrives, try again later.`
              : `${recipient} is invited. If no email arrives, resend the invitation.`,
          );
        },
      },
    );
  }

  function cancelInvitation(invitation: { id: string; email: string }) {
    if (!start()) return;
    cancel.mutate(invitation, {
      onSuccess: () =>
        setAnnouncement(`Invitation to ${invitation.email} canceled.`),
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 ref={headingRef} tabIndex={-1} className="outline-none">
            Invitations
          </h2>
        </CardTitle>
        {/* Names the organization, because the page heading can be out of view */}
        <CardDescription id={`${id}-description`} className="wrap-anywhere">
          {canInvite
            ? isFull
              ? `${organizationLabel} has no free places.`
              : `Invite people to ${organizationLabel} as members.${
                  usage
                    ? ` ${usage.free} of ${formatCount(usage.limit, "place")} left${usage.reserved > 0 ? ", counting pending invitations" : ""}.`
                    : ""
                }`
            : user.isAnonymous
              ? "Guests cannot invite people."
              : `Verify your email address to invite people: log in again with a code sent to ${user.email}.${
                  // A new session starts in the oldest membership
                  organizations.length > 1
                    ? " You may have to switch back to this organization."
                    : ""
                }`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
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
            <Label htmlFor={`${id}-email`}>Email address</Label>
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
                disabled={isSwitching}
              >
                {isInviting ? "Inviting..." : "Invite"}
              </Button>
            </div>
          </form>
        )}
        {/* Not for a guest, who could not sign back in. */}
        {!canInvite && !user.isAnonymous && (
          <SignInAgain label="Log in again" />
        )}

        {/* Outside the form, which is gone if the refusal was for the last place. */}
        {formError && (
          <p
            id={`${id}-error`}
            role="alert"
            className="text-sm wrap-anywhere text-destructive"
          >
            {formError.message || "Something went wrong."}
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
          {announcement}
        </output>
        {/* After the messages, or an invite that took the last place would look refused */}
        {canInvite && isFull && (
          <div
            ref={focusHeadingOnRemoval}
            className="flex flex-col items-start gap-3 text-sm"
          >
            <p>
              The plan includes {formatCount(usage.limit, "member")}, and you
              have {usage.members}
              {usage.reserved > 0 &&
                `, plus ${formatCount(usage.reserved, "pending invitation")}${
                  // The list below also has those that hold no place
                  usage.reserved < data.invitations.length
                    ? " with a working link"
                    : ""
                }`}
              .{" "}
              {/* An organization always has a member, so one place is never free */}
              {usage.limit === 1
                ? "To invite people, you need a plan with more members."
                : "You can invite people once there’s a free place on your plan."}
            </p>
            <Button asChild variant="outline" size="lg" className="max-sm:h-11">
              <Link to="/settings/billing">Go to billing</Link>
            </Button>
          </div>
        )}

        {data.invitations.length > 0 && (
          <section className="border-t pt-4">
            <h3
              id={`${id}-pending`}
              className="mb-2 text-sm font-medium text-muted-foreground"
            >
              Pending invitations
            </h3>
            {rowAlert}
            <ul
              role="list"
              className="divide-y"
              aria-labelledby={`${id}-pending`}
            >
              {data.invitations.map((invitation) => {
                const isResending =
                  pendingEmail === invitation.email && !isInviting;
                const isCanceling =
                  cancel.isPending && cancel.variables.id === invitation.id;
                // Its own place is not needed twice, so a full organization can
                // still resend, but not renew an invitation that holds none.
                const canResend =
                  canInvite &&
                  (!usage || usage.free + (invitation.isUsable ? 1 : 0) > 0);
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
                          Expires on{" "}
                          {new Date(invitation.expiresAt).toLocaleDateString(
                            undefined,
                            { dateStyle: "medium" },
                          )}
                        </p>
                      ) : (
                        <p className="text-xs text-destructive">
                          The link no longer works.
                          {canResend
                            ? " Resend the invitation to renew it."
                            : canInvite &&
                              usage?.limit !== 1 && // Never has a free place
                              " You can renew it once there’s a free place on your plan."}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 gap-2">
                      {canResend && (
                        <Button
                          ref={focusHeadingOnRemoval}
                          variant="outline"
                          className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                          aria-label={`Resend invitation to ${invitation.email}${isResending ? " (resending)" : ""}`}
                          aria-disabled={isBusy}
                          disabled={isSwitching}
                          onClick={() => send(invitation.email, true)}
                        >
                          {/* Same text while busy: a longer one moves the buttons */}
                          Resend
                        </Button>
                      )}
                      <Button
                        ref={focusHeadingOnRemoval}
                        // Alone, a ghost button would look indented on mobile
                        variant={canResend ? "ghost" : "outline"}
                        className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                        aria-label={`Cancel invitation to ${invitation.email}${isCanceling ? " (canceling)" : ""}`}
                        aria-disabled={isBusy}
                        disabled={isSwitching}
                        onClick={() => cancelInvitation(invitation)}
                      >
                        Cancel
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

const normalizeEmail = (email: string) => email.trim().toLowerCase();
