import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input, Label } from "@repo/ui";
import { KeyRound } from "lucide-react";
import { useId, useRef, useState } from "react";

import { SignInAgain } from "#components/auth";
import type { User } from "#lib/auth";
import { formatDate } from "#lib/format-date";
import {
  isSessionNotFreshError,
  accessDenied,
  useAddPasskey,
  useDeletePasskey,
  usePasskeysQuery,
} from "#lib/queries/passkey";

import { CardFrame, ErrorAlert, LiveStatus } from "./card-parts";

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

/** Words the codes of a failed browser prompt. `getUiMessage()` words the rest. */
function promptFailureMessage(error: Error): MessageDescriptor | undefined {
  const code = "code" in error ? error.code : undefined;
  if (code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") {
    return msg`This device already has a passkey for your account.`;
  }
  // Mostly a dismissed prompt or a timeout, which browsers report alike
  if (
    code === "ERROR_CEREMONY_ABORTED" ||
    code === "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY"
  ) {
    return msg`Adding the passkey was canceled or timed out.`;
  }
  if (typeof code === "string" && code.startsWith("ERROR_")) {
    return msg`Could not add the passkey. Try again.`;
  }
  return undefined;
}
