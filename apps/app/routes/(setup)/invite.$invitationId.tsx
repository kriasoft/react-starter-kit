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
import { ORGANIZATION_ERROR_CODES } from "better-auth/client/plugins";
import { type ReactNode, useState } from "react";

import { SignInAgain } from "#components/auth";
import { returnToSearchSchema } from "#lib/auth-config";
import { getErrorStatus } from "#lib/errors";
import { getOrganizationLabel } from "#lib/organization-names";
import {
  invitationQueryOptions,
  useAcceptInvitation,
  useIsAcceptingInvitation,
  useIsRejectingInvitation,
  useRejectInvitation,
} from "#lib/queries/invitation";
import {
  useIsActivatingOrganization,
  useOrganizationsQuery,
} from "#lib/queries/organization";
import { useSessionQuery } from "#lib/queries/session";

// Behind the layout's guard: a signed-out recipient logs in or signs up first,
// and `returnTo` leads back here. Not in `(app)`, because the recipient may have
// no organization yet. This page's own `returnTo` is where to go afterwards.
export const Route = createFileRoute("/(setup)/invite/$invitationId")({
  staticData: { title: "Invitation" },
  // The URL already says what the ID is of, so it leaves out the prefix.
  params: {
    parse: ({ invitationId }) => ({ invitationId: `inv_${invitationId}` }),
    stringify: ({ invitationId }) => ({
      invitationId: invitationId.replace(/^inv_/, ""),
    }),
  },
  validateSearch: returnToSearchSchema,
  component: Invite,
});

function Invite() {
  const { invitationId } = Route.useParams();
  const { data: session } = useSessionQuery();

  // Keyed, so that an answer does not outlive its invitation or user.
  return (
    <Invitation
      key={`${session?.user.id}:${invitationId}`}
      invitationId={invitationId}
      userId={session?.user.id}
      userEmail={session?.user.email}
    />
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
  const reject = useRejectInvitation(userId, invitationId);
  const isRejecting = useIsRejectingInvitation(userId, invitationId);
  const [wasRejecting] = useState(isRejecting); // When the page was opened
  const isAccepting = useIsAcceptingInvitation(userId);
  const isActivating = useIsActivatingOrganization(userId);
  const { returnTo } = Route.useSearch();
  const { data: organizations = [] } = useOrganizationsQuery(userId);
  const {
    data: invitation,
    error,
    isFetching,
    refetch,
  } = useQuery({
    ...invitationQueryOptions(invitationId, userId),
    // Already used up. The page remounts while joining.
    enabled: !isAccepting && !isRejecting && !reject.isSuccess,
  });

  // A refetch without data clears the error first. Keep showing it until there is
  // an answer, or the notice would flash and its button lose the focus.
  const [lastError, setLastError] = useState(error);
  if (error && error !== lastError) setLastError(error);
  const shownError = error ?? (invitation ? null : lastError);

  // Declining removes the loaded invitation
  const shown = invitation ?? reject.variables;
  const organizationLabel = shown
    ? getOrganizationLabel(
        { id: shown.organizationId, name: shown.organizationName },
        organizations,
      )
    : "the organization";

  const accept = useAcceptInvitation(userId, returnTo);

  // The buttons are gone after an answer, and the focus with them.
  const hasTriedToAnswer = wasRejecting || !accept.isIdle || !reject.isIdle;

  if (reject.isSuccess) {
    return (
      <Notice
        focusTitle
        title="Invitation declined"
        description={`You declined to join ${organizationLabel}.`}
      >
        <ContinueLink />
      </Notice>
    );
  }

  // Not while accepting, which uses the invitation up before the page is left.
  if (shownError && !isAccepting) {
    const code = "code" in shownError ? shownError.code : undefined;

    if (
      code ===
      ORGANIZATION_ERROR_CODES.YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION.code
    ) {
      return (
        <Notice
          title="This invitation is for another account"
          description={`You’re signed in as ${userEmail}. Log in with the email address that received the invitation.`}
        >
          <SignInAgain label="Use another account">
            <ContinueLink variant="outline" />
          </SignInAgain>
        </Notice>
      );
    }
    if (
      code ===
      ORGANIZATION_ERROR_CODES.EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION.code
    ) {
      return (
        <Notice
          title="Verify your email address"
          description={`To open this invitation, log in again and choose “Continue with email”. The code sent to ${userEmail} verifies your address.`}
        >
          <SignInAgain label="Log in again">
            <ContinueLink variant="outline" />
          </SignInAgain>
        </Notice>
      );
    }
    if (getErrorStatus(shownError) === 400) {
      return <InvalidInvitation focusTitle={hasTriedToAnswer} />;
    }
    // Even with a loaded invitation: it may be the previous account's, or used.
    return (
      <Notice
        focusTitle={hasTriedToAnswer}
        title="Could not load the invitation"
        description={shownError.message || "Something went wrong."}
      >
        <div className="flex flex-wrap gap-2">
          <Button
            size="lg"
            className="max-sm:h-11 aria-disabled:opacity-50"
            aria-disabled={isFetching} // Keeps the focus, unlike `disabled`
            onClick={() => {
              if (!isFetching) void refetch();
            }}
          >
            {isFetching ? "Loading..." : "Try again"}
          </Button>
          <ContinueLink variant="outline" />
        </div>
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
  if (invitation.role !== "member") return <InvalidInvitation />;

  // Shown with `aria-disabled`, because `disabled` would drop the focus, and a
  // failure leaves the buttons in place.
  const isLocked = isRejecting || isActivating;
  const failure = accept.error ?? reject.error;

  return (
    <Notice
      title={`Join ${organizationLabel}`}
      description={`${invitation.inviterEmail} invited you to join as a member.`}
    >
      <p className="text-sm wrap-anywhere text-muted-foreground">
        You’re signed in as{" "}
        <span className="inline-block max-w-full">{userEmail}</span>.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="lg"
          className="max-sm:h-11 aria-disabled:opacity-50"
          aria-disabled={isLocked}
          onClick={() => {
            if (isLocked) return;
            reject.reset();
            accept.mutate(invitation);
          }}
        >
          {isAccepting ? "Joining..." : "Accept invitation"}
        </Button>
        <Button
          variant="outline"
          size="lg"
          className="max-sm:h-11 aria-disabled:opacity-50"
          aria-disabled={isLocked}
          onClick={() => {
            if (isLocked) return;
            accept.reset();
            reject.mutate(invitation);
          }}
        >
          {isRejecting ? "Declining..." : "Decline"}
        </Button>
      </div>
      {failure && (
        <>
          <p role="alert" className="text-sm text-destructive">
            {failure.message || "Something went wrong."}
          </p>
          {/* A way out that keeps the invitation, which may work later */}
          <ContinueLink variant="outline" label="Leave invitation page" />
        </>
      )}
    </Notice>
  );
}

function InvalidInvitation({ focusTitle }: { focusTitle?: boolean }) {
  return (
    <Notice
      focusTitle={focusTitle}
      title="This invitation is no longer valid"
      description="It has expired, was canceled or has already been used. If you still need access, ask for a new one."
    >
      <ContinueLink />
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

/** Through the onboarding page, which lets users with an organization pass. */
function ContinueLink({
  variant,
  label = "Continue",
}: {
  variant?: "outline";
  label?: string;
}) {
  const { returnTo } = Route.useSearch();

  return (
    <Button asChild size="lg" variant={variant} className="max-sm:h-11">
      <Link to="/onboarding" search={{ returnTo }}>
        {label}
      </Link>
    </Button>
  );
}
