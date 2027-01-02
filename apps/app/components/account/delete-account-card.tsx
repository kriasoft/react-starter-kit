import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@repo/ui";
import { Trash2 } from "lucide-react";

import type { User } from "#lib/auth";

import { CardFrame } from "./card-parts";
import { DeleteAccountDialog } from "./delete-account-dialog";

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
