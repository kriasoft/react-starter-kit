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
import { useId, useRef, useState } from "react";

import { SignInAgain } from "#components/auth";
import type { User } from "#lib/auth";
import { getErrorStatus } from "#lib/errors";
import {
  useCancelInvitation,
  useInviteMember,
  usePendingInvitationsQuery,
} from "#lib/queries/invitation";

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
  const { isSwitching, labelOf, organizations } = useOrganizationSwitcher();
  // The one people are invited to, even if another tab has switched meanwhile
  const organization = organizations.find(({ id }) => id === organizationId);
  const [email, setEmail] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const id = useId();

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

  const canInvite = user.emailVerified && !user.isAnonymous;

  // Shown with `aria-disabled`, because `disabled` would drop the focus.
  const isBusy = invite.isPending || cancel.isPending;
  const pendingEmail = invite.isPending ? invite.variables.email : undefined;
  const isInviting = invite.isPending && !invite.variables.resend;
  // An error of a row must not be read out as one of the form's field.
  const formError = invite.variables?.resend ? null : invite.error;
  const rowError = invite.variables?.resend ? invite.error : cancel.error;

  const rowAlert = rowError && (
    <p role="alert" className="text-sm text-destructive">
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
            ? `Invite people to ${organization ? labelOf(organization) : "this organization"} as members.`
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
        {canInvite ? (
          <form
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
                className="max-sm:h-11 aria-disabled:opacity-50"
                aria-disabled={isBusy}
                disabled={isSwitching}
              >
                {isInviting ? "Inviting..." : "Invite"}
              </Button>
            </div>
            {formError && (
              <p
                id={`${id}-error`}
                role="alert"
                className="text-sm text-destructive"
              >
                {formError.message || "Something went wrong."}
              </p>
            )}
          </form>
        ) : (
          // Not for a guest, who could not sign back in.
          !user.isAnonymous && <SignInAgain label="Log in again" />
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
                          {canInvite && " Resend the invitation to renew it."}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 gap-2">
                      {canInvite && (
                        <Button
                          variant="outline"
                          className="max-sm:h-11 aria-disabled:opacity-50"
                          aria-label={`${isResending ? "Resending" : "Resend"} invitation to ${invitation.email}`}
                          aria-disabled={isBusy}
                          disabled={isSwitching}
                          onClick={() => send(invitation.email, true)}
                        >
                          {isResending ? "Resending..." : "Resend"}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        className="max-sm:h-11 aria-disabled:opacity-50"
                        aria-label={`${isCanceling ? "Canceling" : "Cancel"} invitation to ${invitation.email}`}
                        aria-disabled={isBusy}
                        disabled={isSwitching}
                        onClick={({ currentTarget }) => {
                          if (!start()) return;
                          cancel.mutate(invitation, {
                            onSuccess: () => {
                              setAnnouncement(
                                `Invitation to ${invitation.email} canceled.`,
                              );
                              // The button goes with its row. Leave a focus that has moved on.
                              if (
                                document.activeElement === currentTarget ||
                                document.activeElement === document.body
                              ) {
                                headingRef.current?.focus();
                              }
                            },
                          });
                        }}
                      >
                        {isCanceling ? "Canceling..." : "Cancel"}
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
