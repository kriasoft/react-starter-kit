import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import {
  SignInAgainButton,
  useOrganizationSwitcher,
} from "#components/organization";
import { getErrorStatus } from "#lib/errors";
import {
  invitationQueryOptions,
  useAcceptInvitation,
  useIsAcceptingInvitation,
  useRejectInvitation,
} from "#lib/queries/invitation";
import { useSessionQuery } from "#lib/queries/session";

// Behind the layout's guard: a signed-out recipient logs in or signs up first,
// and `returnTo` leads back here.
export const Route = createFileRoute("/(app)/invite/$invitationId")({
  // The URL already says what the ID is of, so it leaves out the prefix.
  params: {
    parse: ({ invitationId }) => ({ invitationId: `inv_${invitationId}` }),
    stringify: ({ invitationId }) => ({
      invitationId: invitationId.replace(/^inv_/, ""),
    }),
  },
  component: Invite,
});

function Invite() {
  const { invitationId } = Route.useParams();
  const { data: session } = useSessionQuery();

  // Keyed, so that an answer does not outlive its invitation or user.
  return (
    <div className="mx-auto max-w-lg p-6">
      <Invitation
        key={`${session?.user.id}:${invitationId}`}
        invitationId={invitationId}
        userId={session?.user.id}
        userEmail={session?.user.email}
      />
    </div>
  );
}

function Invitation({
  invitationId,
  userId,
  userEmail,
}: {
  invitationId: string;
  userId: string | undefined;
  userEmail: string | undefined;
}) {
  const isAccepting = useIsAcceptingInvitation();
  const { isSwitching, labelOf, announce } = useOrganizationSwitcher();
  const {
    data: invitation,
    error,
    refetch,
  } = useQuery({
    ...invitationQueryOptions(invitationId, userId),
    // The page remounts while joining, when the invitation is already used up.
    enabled: !isAccepting,
  });

  const organizationLabel = invitation
    ? labelOf({
        id: invitation.organizationId,
        name: invitation.organizationName,
      })
    : "the organization";

  const accept = useAcceptInvitation(userId, () =>
    announce(`Joined ${organizationLabel}`),
  );
  const reject = useRejectInvitation(userId);

  // The buttons are gone after an answer, and the focus with them.
  const hasAnswered = !accept.isIdle || !reject.isIdle;

  if (reject.isSuccess) {
    return (
      <Notice
        focusTitle
        title="Invitation declined"
        description={`You declined to join ${organizationLabel}.`}
      >
        <DashboardLink />
      </Notice>
    );
  }

  // Not while accepting, which uses the invitation up before the page is left.
  if (error && !isAccepting) {
    const code = "code" in error ? error.code : undefined;

    if (code === "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION") {
      return (
        <Notice
          title="This invitation is for another account"
          description={`You’re signed in as ${userEmail}. Log in with the email address that received the invitation.`}
        >
          <div className="flex flex-wrap gap-2">
            <SignInAgainButton>Use another account</SignInAgainButton>
            <DashboardLink variant="outline" />
          </div>
        </Notice>
      );
    }
    if (code === "EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION") {
      return (
        <Notice
          title="Verify your email address"
          description={`To open this invitation, log in again and choose “Continue with email”. The code sent to ${userEmail} verifies your address.`}
        >
          <SignInAgainButton>Log in again</SignInAgainButton>
        </Notice>
      );
    }
    if (getErrorStatus(error) === 400) {
      return <DeadEnd focusTitle={hasAnswered} />;
    }
    // Even with a loaded invitation: it may be the previous account's, or used.
    return (
      <Notice
        focusTitle={hasAnswered}
        title="Could not load the invitation"
        description={error.message || "Something went wrong."}
      >
        <Button size="lg" onClick={() => refetch()}>
          Try again
        </Button>
      </Notice>
    );
  }

  if (!invitation) {
    return (
      <>
        <h1 className="sr-only">Invitation</h1>
        <p className="text-sm text-muted-foreground">Loading invitation...</p>
      </>
    );
  }

  // The API refuses to accept it.
  if (invitation.role !== "member") return <DeadEnd />;

  const isLocked = reject.isPending || isSwitching; // Accepting switches
  const failure = accept.error ?? reject.error;

  return (
    <Notice
      title={`Join ${organizationLabel}`}
      description={`${invitation.inviterEmail} invited you to join as a member.`}
    >
      <p className="text-sm wrap-anywhere text-muted-foreground">
        You’re signed in as {userEmail}.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="lg"
          className="max-sm:h-11"
          disabled={isLocked}
          onClick={() => {
            reject.reset();
            accept.mutate(invitation);
          }}
        >
          {isAccepting ? "Joining..." : "Accept invitation"}
        </Button>
        <Button
          variant="outline"
          size="lg"
          className="max-sm:h-11"
          disabled={isLocked}
          onClick={() => {
            accept.reset();
            reject.mutate(invitation.id);
          }}
        >
          Decline
        </Button>
      </div>
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {failure.message || "Something went wrong."}
        </p>
      )}
    </Notice>
  );
}

function DeadEnd({ focusTitle }: { focusTitle?: boolean }) {
  return (
    <Notice
      focusTitle={focusTitle}
      title="This invitation is no longer valid"
      description="It has expired, was canceled or has already been used. If you still need access, ask for a new one."
    >
      <DashboardLink />
    </Notice>
  );
}

const focus = (element: HTMLElement | null) => element?.focus();

function Notice({
  focusTitle,
  title,
  description,
  children,
}: {
  focusTitle?: boolean;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl leading-tight wrap-anywhere">
          <h1
            ref={focusTitle ? focus : undefined}
            tabIndex={-1}
            className="outline-none"
          >
            {title}
          </h1>
        </CardTitle>
        <CardDescription className="wrap-anywhere">
          {description}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

function DashboardLink({ variant }: { variant?: "outline" }) {
  return (
    <Button asChild size="lg" variant={variant} className="max-sm:h-11">
      <Link to="/">Go to dashboard</Link>
    </Button>
  );
}
