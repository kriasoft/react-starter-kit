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
  Bot,
  KeyRound,
  type LucideIcon,
  MonitorSmartphone,
  Palette,
  Trash2,
  UserRound,
} from "lucide-react";
import { type ReactNode, type Ref, useId, useRef, useState } from "react";

import { SignInAgain } from "#components/auth";
import { THEME_OPTIONS } from "#components/theme-options";
import type { User } from "#lib/auth";
import { getOrganizationLabel } from "#lib/organization-names";
import {
  useDisconnectAssistant,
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
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  );
}

function ErrorAlert({ error, message }: { error: Error; message?: string }) {
  return (
    <p role="alert" className="text-sm text-destructive">
      {message || error.message || "Something went wrong."}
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
      title="Profile"
      description="The name shown to people in your organizations."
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
        <Label htmlFor={`${id}-name`}>Name</Label>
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
            title="Enter at least one non-space character."
            autoComplete="name"
            className="h-11 sm:h-10"
          />
          <Button
            type="submit"
            size="lg"
            className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            aria-disabled={!canSave} // Keeps the focus, unlike `disabled`
          >
            {save.isPending ? "Saving..." : "Save name"}
          </Button>
        </div>
      </form>
      {save.error && <ErrorAlert error={save.error} />}
      {/* Only while the session still has the saved name */}
      <LiveStatus>
        {save.isSuccess && save.variables === user.name ? "Name saved." : ""}
      </LiveStatus>
    </CardFrame>
  );
}

export function PasskeysCard({ user }: { user: User }) {
  const id = useId();
  const [passkeyName, setPasskeyName] = useState("");
  const [announcement, setAnnouncement] = useState("");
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
    setAnnouncement("");
    return true;
  }

  return (
    <CardFrame
      icon={KeyRound}
      title="Passkeys"
      headingRef={headingRef}
      description="Log in with your fingerprint, face, screen lock or security key instead of an email code."
    >
      {(error || passkeys === accessDenied) && (
        <p role="alert" className="text-sm text-destructive">
          Could not load passkeys.
        </p>
      )}
      {/* A failed refresh keeps the list, and with it the focus. Denial hides it. */}
      {passkeys === accessDenied ? null : !passkeys ? (
        !error && <p className="text-sm text-muted-foreground">Loading...</p>
      ) : passkeys.length === 0 ? (
        <p className="text-sm text-muted-foreground">No passkeys yet.</p>
      ) : (
        <ul role="list" className="divide-y">
          {passkeys.map((passkey) => {
            const label = passkey.name || "Unnamed passkey";
            const addedText = `added ${new Date(passkey.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`;
            const isRemoving =
              remove.isPending && remove.variables.id === passkey.id;
            return (
              <li
                key={passkey.id}
                className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0 sm:items-center"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium wrap-anywhere">{label}</p>
                  <p className="text-xs text-muted-foreground first-letter:uppercase">
                    {addedText}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  className="text-destructive hover:bg-transparent hover:text-destructive dark:hover:bg-transparent max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                  // With the date, so that two passkeys with one name can be told apart
                  aria-label={`Remove ${label}, ${addedText}${isRemoving ? " (removing)" : ""}`}
                  aria-disabled={isBusy}
                  onClick={({ currentTarget }) => {
                    if (!beginAction()) return;
                    remove.mutate(passkey, {
                      onSuccess: () => {
                        setAnnouncement(`${label} removed.`);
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
                  Remove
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
              setAnnouncement("Passkey added.");
            },
          });
        }}
      >
        <Label htmlFor={`${id}-passkey`}>Passkey name (optional)</Label>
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
            {add.isPending ? "Adding..." : "Add passkey"}
          </Button>
        </div>
      </form>

      {/* A guest cannot log back in to the same account, so no button */}
      {isSessionNotFreshError(failure) && user.isAnonymous && (
        <p role="alert" className="text-sm text-destructive">
          This guest session is more than a day old. Sign in with an account to
          add a passkey.
        </p>
      )}
      {isSessionNotFreshError(failure) && !user.isAnonymous && (
        <>
          <p role="alert" className="text-sm text-destructive">
            You logged in more than a day ago. To add a passkey, log in again
            first.
          </p>
          <SignInAgain label="Log in again" />
        </>
      )}
      {failure && !isSessionNotFreshError(failure) && (
        <ErrorAlert error={failure} message={promptFailureMessage(failure)} />
      )}
      <LiveStatus>{announcement}</LiveStatus>
    </CardFrame>
  );
}

export function SessionsCard({ user }: { user: User }) {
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
      title="Sessions"
      description="Sign out every other browser and device. This one stays signed in."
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
        {revoke.isPending ? "Signing out..." : "Sign out other sessions"}
      </Button>
      {revoke.error && <ErrorAlert error={revoke.error} />}
      <LiveStatus>
        {revoke.isSuccess ? "Other sessions are signed out." : ""}
      </LiveStatus>
    </CardFrame>
  );
}

/**
 * AI assistants that the user has let into an organization. Hidden while there are
 * none, which is always so in a deployment without MCP. Not when they fail to load,
 * because this is where the user ends their access.
 */
export function ConnectedAssistantsCard({ user }: { user: User }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [announcement, setAnnouncement] = useState("");
  const { data: connections, error } = useMcpConnectionsQuery(user.id);
  // All of them, so that a name is told apart from one that is not connected
  const { data: organizations = [] } = useOrganizationsQuery(user.id);
  const disconnect = useDisconnectAssistant(user.id);

  // Stays after the last one is gone, to say so
  if (!connections?.length && !announcement && !error) return null;

  return (
    <CardFrame
      icon={Bot}
      title="Connected assistants"
      headingRef={headingRef}
      description="Applications that can act for you in one of your organizations."
    >
      {error && (
        <p role="alert" className="text-sm text-destructive">
          Could not load connected assistants.
        </p>
      )}
      {connections?.length ? (
        <ul role="list" className="divide-y">
          {connections.map((connection) => {
            const name = connection.clientName || "Unnamed application";
            const label = getOrganizationLabel(
              {
                id: connection.organizationId,
                name: connection.organizationName,
                slug: connection.organizationSlug,
              },
              organizations,
            );
            return (
              <li
                key={connection.id}
                className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0 sm:items-center"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium wrap-anywhere">{name}</p>
                  <p className="text-xs wrap-anywhere text-muted-foreground">
                    {label}, connected{" "}
                    {new Date(connection.connectedAt).toLocaleDateString(
                      undefined,
                      { dateStyle: "medium" },
                    )}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  className="text-destructive hover:bg-transparent hover:text-destructive dark:hover:bg-transparent max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                  aria-label={`Disconnect ${name} from ${label}`}
                  aria-disabled={disconnect.isPending} // Keeps the focus, unlike `disabled`
                  onClick={() => {
                    if (disconnect.isPending) return;
                    setAnnouncement("");
                    disconnect.mutate(connection.id, {
                      onSuccess: () => {
                        setAnnouncement(`${name} is disconnected.`);
                        // The button went with its row
                        headingRef.current?.focus();
                      },
                    });
                  }}
                >
                  Disconnect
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

export function AppearanceCard() {
  const { theme, setTheme } = useTheme();
  const themeLabelId = useId();

  return (
    <CardFrame
      icon={Palette}
      title="Appearance"
      description="Saved in this browser only."
    >
      <div className="@container">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            {/* Not a <label>: it names a radiogroup, which htmlFor can't target. */}
            <Label asChild>
              <span id={themeLabelId}>Theme</span>
            </Label>
            <p className="text-sm text-muted-foreground">
              Choose light, dark, or follow your OS setting.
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
            className="shrink-0 rounded-lg border bg-muted p-1"
          >
            {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
              <ToggleGroupItem
                key={value}
                value={value}
                className="gap-1.5 text-muted-foreground hover:bg-transparent hover:text-foreground max-sm:h-11 data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-sm"
              >
                <Icon className="@max-3xs:hidden" />
                {label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      </div>
    </CardFrame>
  );
}

export function DeleteAccountCard({ user }: { user: User }) {
  return (
    <CardFrame
      icon={Trash2}
      title="Delete account"
      description="Permanently deletes your account, and the organizations that only you belong to."
      className="border-destructive/50"
    >
      <DeleteAccountDialog user={user}>
        <Button
          variant="destructive"
          size="lg"
          className="max-sm:h-11 md:self-start"
        >
          Delete account
        </Button>
      </DeleteAccountDialog>
    </CardFrame>
  );
}

/** Replaces the technical messages of a failed browser prompt. */
function promptFailureMessage(error: Error): string | undefined {
  const code = "code" in error ? error.code : undefined;
  if (code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") {
    return "This device already has a passkey for your account.";
  }
  // Browsers report a dismissed prompt and a timeout alike
  if (
    code === "ERROR_CEREMONY_ABORTED" ||
    code === "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY"
  ) {
    return "Adding the passkey was canceled or timed out.";
  }
  // Other codes carry SimpleWebAuthn's or the plugin's own text, which is not for users
  if (
    code === "AUTH_CANCELLED" ||
    (typeof code === "string" && code.startsWith("ERROR_"))
  ) {
    return "Could not add the passkey. Try again.";
  }
  return undefined;
}
