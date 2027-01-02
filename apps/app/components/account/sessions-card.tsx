import { useLingui } from "@lingui/react/macro";
import { Button } from "@repo/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MonitorSmartphone } from "lucide-react";

import type { User } from "#lib/auth";
import { revokeOtherSessions, sessionQueryKey } from "#lib/queries/session";

import { CardFrame, ErrorAlert, LiveStatus } from "./card-parts";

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
