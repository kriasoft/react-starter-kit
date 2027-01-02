import { Trans, useLingui } from "@lingui/react/macro";
import { MAX_USER_NAME_LENGTH } from "@repo/shared";
import { Button, Input, Label } from "@repo/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { UserRound } from "lucide-react";
import { useId, useState } from "react";

import type { User } from "#lib/auth";
import { sessionQueryKey, updateUserName } from "#lib/queries/session";

import { CardFrame, ErrorAlert, LiveStatus } from "./card-parts";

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
