import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ORGANIZATION_ERROR_CODES } from "better-auth/client/plugins";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

import { SignInAgain } from "#components/auth";
import { getUiMessage } from "#lib/error-messages";
import { getErrorStatus } from "#lib/errors";
import { translate } from "#lib/i18n";
import { getOrganizationLabel } from "#lib/organization-names";
import {
  invitationQueryOptions,
  useAcceptInvitation,
  useIsAcceptingInvitation,
  useIsRejectingInvitation,
  useRejectInvitation,
} from "#lib/queries/invitation";
import { useOrganizationsQuery } from "#lib/queries/organization";
import { useSessionQuery } from "#lib/queries/session";

// Behind the layout's guard: a signed-out recipient logs in or signs up first,
// and `returnTo` leads back here. Not in `(app)`, because the recipient may have
// no organization yet.
export const Route = createFileRoute("/(setup)/invite/$invitationId")({
  staticData: { title: msg`Invitation` },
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
  const { t, i18n } = useLingui();
  const reject = useRejectInvitation(userId, invitationId);
  const isRejecting = useIsRejectingInvitation(userId, invitationId);
  const isAccepting = useIsAcceptingInvitation(userId);
  const { data: organizations = [] } = useOrganizationsQuery(userId);
  const {
    data: invitation,
    error,
    isFetching,
    refetch,
  } = useQuery({
    ...invitationQueryOptions(invitationId, userId),
    // Already used up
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
        {
          id: shown.organizationId,
          name: shown.organizationName,
          slug: shown.organizationSlug,
        },
        organizations,
      )
    : ""; // Not shown without one

  const accept = useAcceptInvitation(userId);

  if (reject.isSuccess) {
    return (
      <Notice
        title={t`Invitation declined`}
        description={t`You declined to join ${organizationLabel} as a member.`}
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
          title={t`This invitation is for another account`}
          description={t`You’re signed in as ${userEmail}. Log in with the email address that received the invitation.`}
        >
          <SignInAgain label={t`Use another account`}>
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
          title={t`Verify your email address`}
          description={t`To open this invitation, log in again and choose “Continue with email”. The code sent to ${userEmail} verifies your address.`}
        >
          <SignInAgain label={t`Log in again`}>
            <ContinueLink variant="outline" />
          </SignInAgain>
        </Notice>
      );
    }
    if (getErrorStatus(shownError) === 400) {
      return <InvalidInvitation />;
    }
    // Even with a loaded invitation: it may be the previous account's, or used.
    return (
      <Notice
        title={t`Could not load the invitation`}
        description={translate(i18n, getUiMessage(shownError))}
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
            {isFetching ? t`Loading...` : t`Try again`}
          </Button>
          <ContinueLink variant="outline" />
        </div>
      </Notice>
    );
  }

  if (!invitation) {
    return (
      <>
        <h1 className="sr-only">
          <Trans>Invitation</Trans>
        </h1>
        <p className="text-sm text-muted-foreground">
          <Trans>Loading invitation...</Trans>
        </p>
      </>
    );
  }

  // The API refuses to accept it.
  if (invitation.role !== "member") return <InvalidInvitation />;

  // Shown with `aria-disabled`, because `disabled` would drop the focus, and a
  // failure leaves the buttons in place.
  const isLocked = isRejecting || isAccepting;
  const failure = accept.error ?? reject.error;
  const { inviterEmail } = invitation;

  return (
    <Notice
      title={t`Join ${organizationLabel}`}
      description={t`${inviterEmail} invited you to join as a member.`}
    >
      <p className="text-sm wrap-anywhere text-muted-foreground">
        <Trans>
          You’re signed in as{" "}
          <span className="inline-block max-w-full">{userEmail}</span>.
        </Trans>
      </p>
      <div className="flex flex-wrap gap-2 max-sm:flex-col">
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
          {isAccepting ? t`Joining...` : t`Accept invitation`}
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
          {isRejecting ? t`Declining...` : t`Decline`}
        </Button>
        <ContinueLink variant="ghost" label={t`Not now`} disabled={isLocked} />
      </div>
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {translate(i18n, getUiMessage(failure))}
        </p>
      )}
    </Notice>
  );
}

function InvalidInvitation() {
  const { t } = useLingui();

  return (
    <Notice
      title={t`This invitation is no longer valid`}
      description={t`It has expired, was canceled or has already been used. If you still need access, ask for a new one.`}
    >
      <ContinueLink />
    </Notice>
  );
}

function Notice({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);

  // The focus is lost with the link that led here, or with the previous notice's
  // buttons.
  useLayoutEffect(() => {
    if (document.activeElement === document.body) titleRef.current?.focus();
  }, [title]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl leading-tight wrap-anywhere">
          <h1 ref={titleRef} tabIndex={-1} className="outline-none">
            {title}
          </h1>
        </CardTitle>
        <CardDescription className="wrap-anywhere">
          {description}
        </CardDescription>
      </CardHeader>
      <CardContent className="gap-4">{children}</CardContent>
    </Card>
  );
}

/**
 * Leads to onboarding for a user without an organization. Replaces the page, as
 * accepting does, so that Back does not lead to an invitation that was answered.
 */
function ContinueLink({
  variant,
  label = <Trans>Continue</Trans>,
  disabled,
}: {
  variant?: "outline" | "ghost";
  label?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <Button
      asChild
      size="lg"
      variant={variant}
      className={cn(
        "max-sm:h-11 aria-disabled:opacity-50",
        // Or "Declining..." would push it to the next row
        variant === "ghost" && "px-4",
        // Alone in the card, which would stretch it. The others are in rows.
        !variant && "self-start",
      )}
    >
      <Link to="/" replace disabled={disabled}>
        {label}
      </Link>
    </Button>
  );
}
