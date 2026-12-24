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

import type { User } from "#lib/auth";
import { getErrorStatus } from "#lib/errors";
import {
  useCancelInvitation,
  useInviteMember,
  usePendingInvitationsQuery,
} from "#lib/queries/invitation";

import { useOrganizationSwitcher } from "./organization-switcher-context";
import { SignInAgainButton } from "./sign-in-again-button";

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
  const { isSwitching } = useOrganizationSwitcher();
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
  if (!data?.canInvite) return null;

  const mayInvite = user.emailVerified && !user.isAnonymous;

  // Shown with `aria-disabled`, because `disabled` would drop the focus.
  const isBusy = invite.isPending || cancel.isPending;
  const failure = invite.error ?? cancel.error;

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
          if (!resend) setEmail("");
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
        <CardDescription>
          {mayInvite
            ? "Invite people by email. They join as members."
            : user.isAnonymous
              ? "Guests cannot invite people."
              : `Verify your email address to invite people: log in again with a code sent to ${user.email}.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {mayInvite ? (
          <form
            className="grid gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              const recipient = email.trim().toLowerCase();
              if (recipient) send(recipient, false);
            }}
          >
            <Label htmlFor={`${id}-email`}>Email address</Label>
            <div className="flex gap-2 max-sm:flex-col">
              <Input
                id={`${id}-email`}
                type="email"
                className="h-11 sm:h-10"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                readOnly={isBusy}
                placeholder="jane@example.com"
                autoComplete="off"
                required
                aria-describedby={failure ? `${id}-error` : undefined}
              />
              <Button
                type="submit"
                size="lg"
                className="max-sm:h-11 aria-disabled:opacity-50"
                aria-disabled={isBusy}
                disabled={isSwitching}
              >
                Invite
              </Button>
            </div>
          </form>
        ) : (
          // Signing out would lose a guest's organization.
          !user.isAnonymous && (
            <SignInAgainButton>Log in again</SignInAgainButton>
          )
        )}

        {failure && (
          <p
            id={`${id}-error`}
            role="alert"
            className="text-sm text-destructive"
          >
            {failure.message || "Something went wrong."}
          </p>
        )}
        <output className="block min-h-5 text-sm wrap-anywhere text-muted-foreground">
          {announcement}
        </output>

        {data.invitations.length > 0 && (
          <ul className="divide-y" aria-label="Pending invitations">
            {data.invitations.map((invitation) => (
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
                  <p className="text-xs text-muted-foreground">
                    {invitation.isUsable
                      ? `Pending. Expires on ${new Date(invitation.expiresAt).toLocaleDateString()}`
                      : "The link no longer works. Resend the invitation to renew it."}
                  </p>
                </div>
                {mayInvite && (
                  <Button
                    variant="outline"
                    className="max-sm:h-11 aria-disabled:opacity-50"
                    aria-label={`Resend invitation to ${invitation.email}`}
                    aria-disabled={isBusy}
                    disabled={isSwitching}
                    onClick={() => send(invitation.email, true)}
                  >
                    Resend
                  </Button>
                )}
                <Button
                  variant="ghost"
                  className="max-sm:h-11 aria-disabled:opacity-50"
                  aria-label={`Cancel invitation to ${invitation.email}`}
                  aria-disabled={isBusy}
                  disabled={isSwitching}
                  onClick={() => {
                    if (!start()) return;
                    cancel.mutate(invitation, {
                      onSuccess: () => {
                        setAnnouncement(
                          `Invitation to ${invitation.email} canceled.`,
                        );
                        // The button is gone with its row.
                        headingRef.current?.focus();
                      },
                    });
                  }}
                >
                  Cancel
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
