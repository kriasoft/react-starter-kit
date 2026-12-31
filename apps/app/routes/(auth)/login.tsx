import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { z } from "zod";

import { AuthForm } from "#components/auth";
import { returnToSearchSchema } from "#lib/auth-config";
import { redirectSignedInUser } from "#lib/guards";
import { revalidateSession } from "#lib/queries/session";

export const Route = createFileRoute("/(auth)/login")({
  staticData: { title: msg`Log in` },
  validateSearch: returnToSearchSchema.extend({
    // Set by `useDeleteAccount()`
    deleted: z.literal(true).optional().catch(undefined),
  }),
  beforeLoad: redirectSignedInUser,
  component: LoginPage,
});

function LoginPage() {
  const { t } = useLingui();
  const router = useRouter();
  const queryClient = useQueryClient();
  const search = Route.useSearch();

  async function handleSuccess() {
    await revalidateSession(queryClient, router);
    // Normally `beforeLoad` has redirected by now. It has not if its request
    // failed, and the guard of the next page then offers a retry.
    if (router.state.location.pathname === "/login") {
      await router.navigate({ href: search.returnTo ?? "/" });
    }
  }

  return (
    <main className="flex min-h-svh flex-col items-center justify-center bg-muted/40 p-4 sm:p-6 md:p-10">
      <div className="w-full max-w-sm rounded-xl bg-card p-6 sm:p-8 shadow-sm ring-1 ring-border/50">
        <AuthForm
          mode="login"
          notice={search.deleted && t`Your account has been deleted.`}
          onSuccess={handleSuccess}
          returnTo={search.returnTo}
        />
      </div>
    </main>
  );
}
