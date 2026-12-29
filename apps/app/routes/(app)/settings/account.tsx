import { createFileRoute } from "@tanstack/react-router";
import { Fragment } from "react";

import {
  AppearanceCard,
  ConnectedAssistantsCard,
  DeleteAccountCard,
  PasskeysCard,
  ProfileCard,
  SessionsCard,
} from "#components/account";
import { useSessionQuery } from "#lib/queries/session";

export const Route = createFileRoute("/(app)/settings/account")({
  staticData: { title: "Account" },
  component: Account,
});

function Account() {
  const { data: session } = useSessionQuery();

  return (
    <div className="flex max-w-2xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-bold">Account</h1>
        {session && (
          <p className="wrap-anywhere text-muted-foreground">
            Signed in as {session.user.email}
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
          <ConnectedAssistantsCard user={session.user} />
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
