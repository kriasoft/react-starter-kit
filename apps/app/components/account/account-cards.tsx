import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { MAX_USER_NAME_LENGTH } from "@repo/shared";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  ToggleGroup,
  ToggleGroupItem,
} from "@repo/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  KeyRound,
  type LucideIcon,
  MonitorSmartphone,
  Palette,
  Plug,
  Trash2,
  UserRound,
} from "lucide-react";
import { type ReactNode, type Ref, useId, useRef, useState } from "react";

import { SignInAgain } from "#components/auth";
import { THEME_OPTIONS } from "#components/theme-options";
import type { User } from "#lib/auth";
import { getUiMessage } from "#lib/error-messages";
import { formatDate } from "#lib/format-date";
import { translate } from "#lib/i18n";
import {
  getOrganizationLabel,
  type Organization,
} from "#lib/organization-names";
import {
  useDisconnectMcpConnection,
  useMcpConnectionsQuery,
} from "#lib/queries/mcp";
import { useOrganizationsQuery } from "#lib/queries/organization";
import {
  isSessionNotFreshError,
  accessDenied,
  useAddPasskey,
  useDeletePasskey,
  usePasskeysQuery,
} from "#lib/queries/passkey";
import {
  revokeOtherSessions,
  sessionQueryKey,
  updateUserName,
} from "#lib/queries/session";
import { useTheme } from "#lib/theme";

import { DeleteAccountDialog } from "./delete-account-dialog";

function CardFrame({
  icon: Icon,
  title,
  headingRef,
  description,
  className,
  children,
}: {
  icon: LucideIcon;
  title: string;
  headingRef?: Ref<HTMLHeadingElement>;
  description: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <div className="flex items-center gap-2">
          <Icon className="size-5" />
          <CardTitle>
            <h2
              ref={headingRef}
              tabIndex={headingRef ? -1 : undefined}
              className={headingRef ? "outline-none" : undefined}
            >
              {title}
            </h2>
          </CardTitle>
        </div>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      {/* Flex gap, not space-y-4: the hidden <LiveStatus> would otherwise add space */}
      <CardContent className="gap-4">{children}</CardContent>
    </Card>
  );
}

function ErrorAlert({
  error,
  message,
}: {
  error: Error;
  message?: MessageDescriptor;
}) {
  const { i18n } = useLingui();

  return (
    <p role="alert" className="text-sm text-destructive">
      {translate(i18n, message ?? getUiMessage(error))}
    </p>
  );
}

/** Mount it before the message, or the first one is not announced. */
function LiveStatus({ children }: { children: string }) {
  return (
    <output
      className={
        children
          ? "block text-sm wrap-anywhere text-muted-foreground"
          : "sr-only"
      }
    >
      {children}
    </output>
  );
}

export function ProfileCard({ user }: { user: User }) {
  const { t } = useLingui();
  const id = useId();
  // Follows the user's name until edited
  const [draft, setDraft] = useState<string>();
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (name: string) => updateUserName(queryClient, user.id, name),
    // Also after a refusal, which can mean that another tab changed the account
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    },
  });
  // Saving an untouched name could undo a change this page has not loaded yet
  const canSave =
    !save.isPending && (draft ?? user.name).trim() !== user.name.trim();

  return (
    <CardFrame
      icon={UserRound}
      title={t`Profile`}
      description={t`The name shown to people in your workspaces.`}
    >
      <form
        className="grid gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canSave) return;
          save.mutate((draft ?? user.name).trim(), {
            onSuccess: () => setDraft(undefined),
          });
        }}
      >
        <Label htmlFor={`${id}-name`}>
          <Trans context="A person’s name">Name</Trans>
        </Label>
        <div className="flex gap-2 max-md:flex-col">
          <Input
            id={`${id}-name`}
            value={draft ?? user.name}
            onChange={(event) => {
              setDraft(event.target.value);
              save.reset(); // The saved result was for the old draft
            }}
            readOnly={save.isPending}
            // `required` alone accepts spaces. The browser says what is wrong.
            required
            pattern=".*\S.*"
            title={t`Enter at least one non-space character.`}
            autoComplete="name"
            maxLength={MAX_USER_NAME_LENGTH}
            className="h-11 sm:h-10"
          />
          <Button
            type="submit"
            size="lg"
            className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            aria-disabled={!canSave} // Keeps the focus, unlike `disabled`
          >
            {save.isPending
              ? t`Saving...`
              : t({ message: "Save name", context: "A person’s name" })}
          </Button>
        </div>
      </form>
      {save.error && <ErrorAlert error={save.error} />}
      {/* Only while the session still has the saved name */}
      <LiveStatus>
        {save.isSuccess && save.variables === user.name
          ? t({ message: "Name saved.", context: "A person’s name" })
          : ""}
      </LiveStatus>
    </CardFrame>
  );
}

export function PasskeysCard({ user }: { user: User }) {
  const { t, i18n } = useLingui();
  const id = useId();
  const [passkeyName, setPasskeyName] = useState("");
  const [announcement, setAnnouncement] = useState<MessageDescriptor>();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { data: passkeys, error } = usePasskeysQuery(user.id);
  const add = useAddPasskey(user.id);
  const remove = useDeletePasskey(user.id);

  // Shown with `aria-disabled`, because `disabled` would drop the focus.
  const isBusy = add.isPending || remove.isPending;
  const failure = add.error ?? remove.error;

  function beginAction() {
    if (isBusy) return false;
    add.reset();
    remove.reset();
    setAnnouncement(undefined);
    return true;
  }

  return (
    <CardFrame
      icon={KeyRound}
      title={t`Passkeys`}
      headingRef={headingRef}
      description={t`Log in with your fingerprint, face, screen lock or security key instead of an email code.`}
    >
      {(error || passkeys === accessDenied) && (
        <p role="alert" className="text-sm text-destructive">
          <Trans>Could not load passkeys.</Trans>
        </p>
      )}
      {/* A failed refresh keeps the list, and with it the focus. Denial hides it. */}
      {passkeys === accessDenied ? null : !passkeys ? (
        !error && (
          <p className="text-sm text-muted-foreground">
            <Trans>Loading...</Trans>
          </p>
        )
      ) : passkeys.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>No passkeys yet.</Trans>
        </p>
      ) : (
        <ul role="list" className="divide-y">
          {passkeys.map((passkey) => {
            const passkeyLabel = passkey.name || t`Unnamed passkey`;
            const addedAt = formatDate(i18n, passkey.createdAt, {
              dateStyle: "medium",
              timeStyle: "short",
            });
            const isRemoving =
              remove.isPending && remove.variables.id === passkey.id;
            return (
              <li
                key={passkey.id}
                className="flex items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium wrap-anywhere">
                    {passkeyLabel}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    <Trans>Added {addedAt}</Trans>
                  </p>
                </div>
                <Button
                  variant="ghost"
                  className="-mr-3 px-3 text-destructive hover:text-destructive max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                  // With the date, so that two passkeys with one name can be told apart
                  aria-label={
                    isRemoving
                      ? t`Remove ${passkeyLabel}, added ${addedAt} (removing)`
                      : t`Remove ${passkeyLabel}, added ${addedAt}`
                  }
                  aria-disabled={isBusy}
                  onClick={({ currentTarget }) => {
                    if (!beginAction()) return;
                    remove.mutate(passkey, {
                      onSuccess: () => {
                        setAnnouncement(
                          passkey.name
                            ? msg`${passkeyLabel} removed.`
                            : msg`Unnamed passkey removed.`,
                        );
                        // The button went with its row. Move focus there only if it still had it.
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
                  {/* Same text while busy: a longer one reflows the row */}
                  <Trans>Remove</Trans>
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      <form
        className="grid gap-1.5 border-t pt-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!beginAction()) return;
          add.mutate(passkeyName.trim() || undefined, {
            onSuccess: () => {
              setPasskeyName("");
              setAnnouncement(msg`Passkey added.`);
            },
          });
        }}
      >
        <Label htmlFor={`${id}-passkey`}>
          <Trans>Passkey name (optional)</Trans>
        </Label>
        <div className="flex gap-2 max-md:flex-col">
          <Input
            id={`${id}-passkey`}
            value={passkeyName}
            onChange={(event) => {
              setPasskeyName(event.target.value);
              // Editing the name keeps the log-in prompt: it is about the session, not the name
              if (!isSessionNotFreshError(add.error)) add.reset();
            }}
            readOnly={add.isPending}
            placeholder="MacBook Pro"
            autoComplete="off"
            className="h-11 sm:h-10"
          />
          <Button
            type="submit"
            size="lg"
            className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            aria-disabled={isBusy}
          >
            {add.isPending ? t`Adding...` : t`Add passkey`}
          </Button>
        </div>
      </form>

      {isSessionNotFreshError(failure) && (
        <>
          <p role="alert" className="text-sm text-destructive">
            <Trans>
              You logged in more than a day ago. To add a passkey, log in again
              first.
            </Trans>
          </p>
          <SignInAgain label={t`Log in again`} />
        </>
      )}
      {failure && !isSessionNotFreshError(failure) && (
        <ErrorAlert error={failure} message={promptFailureMessage(failure)} />
      )}
      <LiveStatus>{announcement ? t(announcement) : ""}</LiveStatus>
    </CardFrame>
  );
}

export function SessionsCard({ user }: { user: User }) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const revoke = useMutation({
    mutationFn: () => revokeOtherSessions(user.id),
    // Re-read even after a refusal: another device may have ended this session
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    },
  });

  return (
    <CardFrame
      icon={MonitorSmartphone}
      title={t`Sessions`}
      description={t`Sign out every other browser and device. This one stays signed in.`}
    >
      <Button
        variant="outline"
        size="lg"
        // Full width below md, like the forms, and its own width above
        className="max-sm:h-11 md:self-start aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        aria-disabled={revoke.isPending} // Keeps the focus, unlike `disabled`
        onClick={() => {
          if (!revoke.isPending) revoke.mutate();
        }}
      >
        {revoke.isPending ? t`Signing out...` : t`Sign out other sessions`}
      </Button>
      {revoke.error && <ErrorAlert error={revoke.error} />}
      <LiveStatus>
        {revoke.isSuccess ? t`Other sessions are signed out.` : ""}
      </LiveStatus>
    </CardFrame>
  );
}

/**
 * What the user has approved on the consent page, not who is online. Hidden while
 * there is nothing, but not when it fails to load, because this is where the user
 * ends access. Approvals outlast MCP being turned off, so it does not ask whether
 * MCP is on.
 */
export function ConnectedAppsCard({ user }: { user: User }) {
  const { t, i18n } = useLingui();
  const headingRef = useRef<HTMLHeadingElement>(null);
  /** The last success, with the connections there were at the time. */
  const [ended, setEnded] = useState<{
    text: MessageDescriptor;
    ids: string[];
  }>();
  const { data: connections, error } = useMcpConnectionsQuery(user.id);
  const { data: organizations = [] } = useOrganizationsQuery(user.id);
  const disconnect = useDisconnectMcpConnection(user.id);

  // Stays once the user has disconnected one: the last row going must not take the
  // heading that gets the focus and the status that says so
  if (!connections?.length && !error && disconnect.isIdle) return null;

  // Also those that are not connected, to tell equal names apart. That list can be
  // out of date, so the connected ones count by their own names too.
  const namesakes = [
    ...organizations,
    ...(connections ?? []).map(toOrganization),
  ];
  // A new connection can be to the same app and workspace, which the message would
  // then deny
  const announcement =
    ended && connections?.every(({ id }) => ended.ids.includes(id))
      ? t(ended.text)
      : "";

  return (
    <CardFrame
      icon={Plug}
      title={t`Connected apps`}
      headingRef={headingRef}
      description={t`Apps you’ve given access to a workspace.`}
    >
      {error && (
        <p role="alert" className="text-sm text-destructive">
          <Trans>Could not load connected apps.</Trans>
        </p>
      )}
      {connections?.length ? (
        <ul role="list" className="divide-y">
          {connections.map((connection) => {
            const clientName = connection.clientName || t`Unnamed app`;
            const organizationLabel = getOrganizationLabel(
              toOrganization(connection),
              namesakes,
            );
            // An element, because `<Trans>` would read `<b>a</b>` in a string as a tag
            const workspace = <>{organizationLabel}</>;
            const connectedAt = formatDate(i18n, connection.connectedAt);
            const isDisconnecting =
              disconnect.isPending && disconnect.variables === connection.id;
            return (
              <li
                key={connection.id}
                className="flex items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium wrap-anywhere">
                    {clientName}
                  </p>
                  <p className="text-xs wrap-anywhere text-muted-foreground">
                    <Trans>
                      {workspace}, connected{" "}
                      <span className="whitespace-nowrap">{connectedAt}</span>
                    </Trans>
                  </p>
                </div>
                <Button
                  variant="ghost"
                  className="-mr-3 px-3 text-destructive hover:text-destructive max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                  aria-label={
                    isDisconnecting
                      ? t`Disconnect ${clientName} from ${organizationLabel} (disconnecting)`
                      : t`Disconnect ${clientName} from ${organizationLabel}`
                  }
                  aria-disabled={disconnect.isPending} // Keeps the focus, unlike `disabled`
                  onClick={({ currentTarget }) => {
                    if (disconnect.isPending) return;
                    setEnded(undefined);
                    disconnect.mutate(connection.id, {
                      onSuccess: () => {
                        setEnded({
                          text: connection.clientName
                            ? msg`Disconnected ${clientName} from ${organizationLabel}`
                            : msg`Disconnected Unnamed app from ${organizationLabel}`,
                          ids: connections.map(({ id }) => id),
                        });
                        // As for passkeys: the button goes with its row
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
                  <Trans>Disconnect</Trans>
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {disconnect.error && <ErrorAlert error={disconnect.error} />}
      <LiveStatus>{announcement}</LiveStatus>
    </CardFrame>
  );
}

const toOrganization = (connection: {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
}): Organization => ({
  id: connection.organizationId,
  name: connection.organizationName,
  slug: connection.organizationSlug,
});

export function AppearanceCard() {
  const { t } = useLingui();
  const { theme, setTheme } = useTheme();
  const themeLabelId = useId();

  return (
    <CardFrame
      icon={Palette}
      title={t`Appearance`}
      description={t`Saved in this browser only.`}
    >
      <div className="@container">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            {/* Not a <label>: it names a radiogroup, which htmlFor can't target. */}
            <Label asChild>
              <span id={themeLabelId}>
                <Trans>Theme</Trans>
              </span>
            </Label>
            <p className="text-sm text-muted-foreground">
              <Trans>Choose light, dark, or follow your OS setting.</Trans>
            </p>
          </div>
          {/* type="single" brings radiogroup semantics and arrow keys, so no
              keyboard handling here. It emits "" when the active item is
              toggled off, which the lookup below ignores. */}
          <ToggleGroup
            type="single"
            spacing={1}
            value={theme}
            onValueChange={(value) => {
              const option = THEME_OPTIONS.find((o) => o.value === value);
              if (option) setTheme(option.value);
            }}
            aria-labelledby={themeLabelId}
            className="flex-wrap rounded-lg border bg-muted p-1"
          >
            {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
              <ToggleGroupItem
                key={value}
                value={value}
                className="gap-1.5 text-muted-foreground hover:bg-transparent hover:text-foreground max-sm:h-11 data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-sm"
              >
                <Icon className="@max-3xs:hidden" />
                {t(label)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      </div>
    </CardFrame>
  );
}

export function DeleteAccountCard({ user }: { user: User }) {
  const { t } = useLingui();

  return (
    <CardFrame
      icon={Trash2}
      title={t`Delete account`}
      description={t`Permanently deletes your account, and the workspaces that only you belong to.`}
      className="ring-destructive/50"
    >
      <DeleteAccountDialog user={user}>
        <Button
          variant="destructive"
          size="lg"
          className="max-sm:h-11 md:self-start"
        >
          <Trans>Delete account</Trans>
        </Button>
      </DeleteAccountDialog>
    </CardFrame>
  );
}

/** Replaces the technical messages of a failed browser prompt. */
function promptFailureMessage(error: Error): MessageDescriptor | undefined {
  const code = "code" in error ? error.code : undefined;
  if (code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") {
    return msg`This device already has a passkey for your account.`;
  }
  // Browsers report a dismissed prompt and a timeout alike
  if (
    code === "ERROR_CEREMONY_ABORTED" ||
    code === "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY"
  ) {
    return msg`Adding the passkey was canceled or timed out.`;
  }
  // Other codes carry SimpleWebAuthn's or the plugin's own text, which is not for users
  if (
    code === "AUTH_CANCELLED" ||
    (typeof code === "string" && code.startsWith("ERROR_"))
  ) {
    return msg`Could not add the passkey. Try again.`;
  }
  return undefined;
}
