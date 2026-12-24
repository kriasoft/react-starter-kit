import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from "@repo/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createFileRoute,
  Link,
  redirect,
  useRouter,
} from "@tanstack/react-router";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { SignInAgain } from "#components/auth";
import type { User } from "#lib/auth";
import { authConfig, returnToSearchSchema } from "#lib/auth-config";
import { checkActiveOrganization } from "#lib/guards";
import {
  getOrganizationLabel,
  type OrganizationSummary,
} from "#lib/organization-names";
import {
  useIsAcceptingInvitation,
  useReceivedInvitationsQuery,
} from "#lib/queries/invitation";
import {
  generateOrganizationSlug,
  hasActiveOrganization,
  isSlugTakenError,
  useCreateOrganization,
  useOrganizationsQuery,
  useSwitchOrganization,
} from "#lib/queries/organization";
import {
  sessionQueryKey,
  updateUserName,
  useSessionQuery,
} from "#lib/queries/session";

// Where the guard of `(app)` sends users without a valid active organization.
// Nothing on this page navigates away: whatever makes an organization active also
// re-runs the guard, which applies the same rule as the one of `(app)`.
export const Route = createFileRoute("/(setup)/onboarding")({
  validateSearch: returnToSearchSchema,
  beforeLoad: async ({ context, location, search }) => {
    if (await checkActiveOrganization({ context, location })) {
      throw redirect({ href: search.returnTo ?? "/" });
    }
  },
  component: Onboarding,
});

function Onboarding() {
  const { data: session } = useSessionQuery();
  const { data: organizations, error } = useOrganizationsQuery(
    session?.user.id,
  );
  const router = useRouter();
  const isDone = hasActiveOrganization(session, organizations);

  // Another tab was faster, or a refetch found that a failed attempt had worked.
  useEffect(() => {
    if (isDone) void router.invalidate();
  }, [isDone, router]);

  // Another tab changed the account, and the new list did not load.
  if (error && !organizations) throw error;
  if (!session || !organizations) return <Loading />;
  if (session.user.isAnonymous) return <GuestNotice />;

  // Keyed, so that a draft does not outlive its user.
  return (
    <Setup
      key={session.user.id}
      user={session.user}
      organizations={organizations}
    />
  );
}

function Setup({
  user,
  organizations,
}: {
  user: User;
  organizations: OrganizationSummary[];
}) {
  const invitationsQuery = useReceivedInvitationsQuery(user.id);
  const invitations = invitationsQuery.data ?? [];
  const switchOrganization = useSwitchOrganization(user.id);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Left with Back: it still makes its organization active when it ends.
  const isAccepting = useIsAcceptingInvitation();

  // Not while retrying, which would drop a draft.
  const isLoading =
    invitationsQuery.isPending && invitationsQuery.errorUpdateCount === 0;
  const hasChoices = organizations.length > 0 || invitations.length > 0;
  // Once open it stays open, so that a refetch cannot drop a draft.
  const [form, setForm] = useState<"closed" | "open" | "requested">("closed");
  if (!isLoading && !hasChoices && form === "closed") setForm("open");

  if (isLoading) return <Loading />;

  const isBusy = switchOrganization.isPending || isSubmitting || isAccepting;

  return (
    <div className="space-y-4">
      <h1 className="mb-6 text-center text-2xl font-bold">
        Welcome to {import.meta.env.VITE_APP_NAME}
      </h1>

      {organizations.length > 0 && (
        <Section
          title="Choose an organization"
          description="You’re a member, but none is active right now."
        >
          <ul className="space-y-2">
            {organizations.map((organization) => (
              <li key={organization.id}>
                <Button
                  variant="outline"
                  size="lg"
                  className="h-auto min-h-11 w-full justify-start py-2 text-left wrap-anywhere whitespace-normal aria-disabled:opacity-50"
                  aria-disabled={isBusy} // Keeps the focus, unlike `disabled`
                  onClick={() => {
                    if (!isBusy) switchOrganization.mutate(organization);
                  }}
                >
                  {getOrganizationLabel(organization, organizations)}
                </Button>
              </li>
            ))}
          </ul>
          <ErrorMessage error={switchOrganization.error} />
        </Section>
      )}

      {invitations.length > 0 && (
        <Section
          title="You’re invited"
          description="Open an invitation to join its organization."
        >
          <ul className="space-y-2">
            {invitations.map(({ id, organizationName }) => (
              <li key={id}>
                <InvitationLink id={id} disabled={isBusy}>
                  {organizationName}
                </InvitationLink>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* Not in the way of the form, because an invitation is optional. */}
      {invitationsQuery.isPending || invitationsQuery.isError ? (
        <div className="flex items-center gap-3 text-sm">
          <p role="alert" className="flex-1 text-destructive">
            Couldn’t check for invitations.
          </p>
          <Button
            variant="outline"
            className="max-sm:h-11 aria-disabled:opacity-50"
            aria-disabled={invitationsQuery.isFetching}
            onClick={() => {
              if (!invitationsQuery.isFetching) void invitationsQuery.refetch();
            }}
          >
            Retry
          </Button>
        </div>
      ) : null}

      {form === "closed" ? (
        <Button
          variant="ghost"
          size="lg"
          className="w-full max-sm:h-11"
          onClick={() => setForm("requested")}
        >
          Create a new organization
        </Button>
      ) : (
        <CreateForm
          user={user}
          isLocked={isBusy}
          onPendingChange={setIsSubmitting}
          // The button that had the focus is gone.
          focusOnMount={form === "requested"}
        />
      )}
    </div>
  );
}

function CreateForm({
  user,
  isLocked,
  onPendingChange,
  focusOnMount,
}: {
  user: User;
  isLocked: boolean;
  onPendingChange: (isPending: boolean) => void;
  focusOnMount: boolean;
}) {
  const id = useId();
  const [name, setName] = useState(user.name.trim());
  // Follows the user's name until edited.
  const [editedOrganizationName, setOrganizationName] = useState<string>();
  const organizationName =
    editedOrganizationName ?? (name.trim() && `${name.trim()}’s organization`);
  // One for all attempts, also after a change of name: it identifies the
  // organization if a failed attempt created it, and so prevents a second one.
  const slugRef = useRef<string>(undefined);
  const queryClient = useQueryClient();
  const { mutateAsync: createOrganization } = useCreateOrganization(user.id);

  const submit = useMutation({
    mutationFn: async (input: { name: string; organizationName: string }) => {
      // First, so that a reload after a failure still has it. Also when it looks
      // unchanged: the session can predate the name saved by a failed attempt.
      await updateUserName(user.id, input.name);
      slugRef.current ??= generateOrganizationSlug(input.organizationName);
      await createOrganization({
        name: input.organizationName,
        slug: slugRef.current,
      });
    },
    onMutate: () => onPendingChange(true),
    onError: (error) => {
      // Better Auth creates an organization before its owner, and the second write
      // can fail.
      if (isSlugTakenError(error)) slugRef.current = undefined;
      // The name can be refused because another tab changed the account.
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    },
    onSettled: () => onPendingChange(false),
  });

  const canSubmit =
    !isLocked && name.trim() !== "" && organizationName.trim() !== "";

  return (
    <Section
      title="Set up your organization"
      description="Your work and billing belong to an organization. You can invite people to it later."
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canSubmit) return;
          submit.mutate({
            name: name.trim(),
            organizationName: organizationName.trim(),
          });
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-name`}>Your name</Label>
          <Input
            id={`${id}-name`}
            className="h-11 sm:h-10"
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoComplete="name"
            // oxlint-disable-next-line jsx-a11y/no-autofocus
            autoFocus={focusOnMount}
            required
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-organization`}>Organization name</Label>
          <Input
            id={`${id}-organization`}
            className="h-11 sm:h-10"
            value={organizationName}
            onChange={(event) => setOrganizationName(event.target.value)}
            placeholder="Acme Inc"
            autoComplete="organization"
            required
          />
        </div>
        <ErrorMessage error={submit.error} />
        <Button
          type="submit"
          size="lg"
          className="max-sm:h-11 aria-disabled:opacity-50"
          aria-disabled={!canSubmit} // Keeps the focus, unlike `disabled`
        >
          {submit.isPending ? "Creating..." : "Continue"}
        </Button>
      </form>
    </Section>
  );
}

function InvitationLink({
  id,
  disabled,
  children,
}: {
  id: string;
  // A creation or switch that ends later would replace the organization joined.
  disabled: boolean;
  children: ReactNode;
}) {
  const { returnTo } = Route.useSearch();

  return (
    <Button
      asChild
      variant="outline"
      size="lg"
      className="h-auto min-h-11 w-full justify-start py-2 wrap-anywhere whitespace-normal aria-disabled:opacity-50"
    >
      <Link
        to="/invite/$invitationId"
        params={{ invitationId: id }}
        search={{ returnTo }}
        disabled={disabled}
      >
        {children}
      </Link>
    </Button>
  );
}

/** The API refuses organizations of guests: signing in for real deletes them. */
function GuestNotice() {
  return (
    <Section
      titleAs="h1"
      title="Create an account to continue"
      description="You’re using a guest session, which can’t have an organization."
    >
      <SignInAgain label="Log in or sign up" />
    </Section>
  );
}

function Loading() {
  return <p className="text-sm text-muted-foreground">Loading...</p>;
}

function ErrorMessage({ error }: { error: Error | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {error.message || authConfig.errors.genericError}
    </p>
  );
}

function Section({
  titleAs: Title = "h2",
  title,
  description,
  children,
}: {
  titleAs?: "h1" | "h2";
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl leading-tight">
          <Title>{title}</Title>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}
