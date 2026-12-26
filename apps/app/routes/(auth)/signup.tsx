import { noop, useQueryClient } from "@tanstack/react-query";
import {
  createFileRoute,
  isRedirect,
  redirect,
  useRouter,
} from "@tanstack/react-router";

import { AuthForm } from "#components/auth";
import { returnToSearchSchema } from "#lib/auth-config";
import { socialProvidersQueryOptions } from "#lib/queries/config";
import {
  isValidSession,
  revalidateSession,
  sessionQueryOptions,
} from "#lib/queries/session";

export const Route = createFileRoute("/(auth)/signup")({
  staticData: { title: "Sign up" },
  validateSearch: returnToSearchSchema,
  beforeLoad: async ({ context, search }) => {
    // Overlap this request with the session check, then render the form once.
    const socialProviders = context.queryClient
      .query(socialProvidersQueryOptions())
      .catch(noop);

    try {
      const session = await context.queryClient.query(sessionQueryOptions());

      // Redirect authenticated users to their destination
      if (isValidSession(session)) {
        throw redirect({ href: search.returnTo ?? "/" });
      }
    } catch (error) {
      // Re-throw redirects, show signup form for fetch errors
      if (isRedirect(error)) throw error;
    }

    await socialProviders;
  },
  component: SignupPage,
});

function SignupPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const search = Route.useSearch();

  async function handleSuccess() {
    await revalidateSession(queryClient, router);
    // Normally `beforeLoad` has redirected by now. It has not if its request
    // failed, and the guard of the next page then offers a retry.
    if (router.state.location.pathname === "/signup") {
      await router.navigate({ href: search.returnTo ?? "/" });
    }
  }

  return (
    <main className="flex min-h-svh flex-col items-center justify-center bg-muted/40 p-4 sm:p-6 md:p-10">
      <div className="w-full max-w-sm rounded-xl bg-background p-6 sm:p-8 shadow-sm ring-1 ring-border/50">
        <AuthForm
          mode="signup"
          onSuccess={handleSuccess}
          returnTo={search.returnTo}
        />
      </div>
    </main>
  );
}
