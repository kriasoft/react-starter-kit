import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { createFileRoute } from "@tanstack/react-router";
import { Fragment } from "react";

import {
  AppearanceCard,
  ConnectedAppsCard,
  DeleteAccountCard,
  PasskeysCard,
  ProfileCard,
  SessionsCard,
} from "#components/account";
import { useSessionQuery } from "#lib/queries/session";

export const Route = createFileRoute("/(app)/settings/account")({
  staticData: { title: msg`Account` },
  component: Account,
});

function Account() {
  const { data: session } = useSessionQuery();
  const email = session?.user.email;

  return (
    <div className="flex max-w-2xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-bold">
          <Trans>Account</Trans>
        </h1>
        {session && (
          <p className="wrap-anywhere text-muted-foreground">
            <Trans>Signed in as {email}</Trans>
          </p>
        )}
      </div>

      {/* Keyed, so that drafts and messages do not outlive an account change in
          another tab. */}
      {session && (
        <Fragment key={session.user.id}>
          <ProfileCard user={session.user} />
          <PasskeysCard user={session.user} />
          <SessionsCard user={session.user} />
          <ConnectedAppsCard user={session.user} />
        </Fragment>
      )}
      <AppearanceCard />
      {session && (
        <DeleteAccountCard
          key={`delete-${session.user.id}`}
          user={session.user}
        />
      )}
    </div>
  );
}
