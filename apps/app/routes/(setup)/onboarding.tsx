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
import { ChevronRight } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { SignInAgain } from "#components/auth";
import type { User } from "#lib/auth";
import { authConfig, returnToSearchSchema } from "#lib/auth-config";
import { canEnterApp } from "#lib/guards";
import {
  getOrganizationLabel,
  MAX_ORGANIZATION_NAME_LENGTH,
  type OrganizationSummary,
} from "#lib/organization-names";
import { useReceivedInvitationsQuery } from "#lib/queries/invitation";
import {
  activateOrganizationMutationKey,
  generateOrganizationSlug,
  hasActiveOrganization,
  isSlugTakenError,
  useCreateOrganization,
  useIsActivatingOrganization,
  useOrganizationsQuery,
  useSwitchOrganization,
} from "#lib/queries/organization";
import {
  sessionQueryKey,
  updateUserName,
  useSessionQuery,
} from "#lib/queries/session";

// Where the guard of `(app)` sends users without a valid active organization.
// The page never opens the app itself: whatever makes an organization active also
// re-runs the guard, which applies the same rule as the one of `(app)`.
export const Route = createFileRoute("/(setup)/onboarding")({
  staticData: { title: "Get started" },
  validateSearch: returnToSearchSchema,
  beforeLoad: async ({ context, location, search }) => {
    if (await canEnterApp({ context, location })) {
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
  const canLeave = hasActiveOrganization(session, organizations);

  // Another tab was faster, or a refetch found that a failed attempt had worked.
  useEffect(() => {
    if (canLeave) void router.invalidate();
  }, [canLeave, router]);

  // Another tab changed the account, and the new list did not load.
  if (error && !organizations) throw error;
  if (!session || !organizations) return <Loading />;
  if (session.user.isAnonymous) return <GuestNotice />;

  // Keyed, so that a draft does not outlive its user.
  return (
    <OnboardingOptions
      key={session.user.id}
      user={session.user}
      organizations={organizations}
    />
  );
}

function OnboardingOptions({
  user,
  organizations,
}: {
  user: User;
  organizations: OrganizationSummary[];
}) {
  const invitationsQuery = useReceivedInvitationsQuery(user.id);
  const invitations = invitationsQuery.data ?? [];
  const switchOrganization = useSwitchOrganization(user.id);
  const organizationsQuery = useOrganizationsQuery(user.id);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const isActivating = useIsActivatingOrganization(user.id);

  // Not while retrying, which would drop a draft.
  const isLoading =
    invitationsQuery.isPending && invitationsQuery.errorUpdateCount === 0;
  // All that are named here, to tell apart equal names
  const knownOrganizations = [
    ...organizations,
    ...invitations.map(({ organizationId, organizationName }) => ({
      id: organizationId,
      name: organizationName,
    })),
  ];
  const hasChoices = organizations.length > 0 || invitations.length > 0;
  // Once open it stays open, so that a refetch cannot drop a draft.
  const [form, setForm] = useState<"closed" | "open" | "requested">("closed");
  if (!isLoading && !hasChoices && form === "closed") setForm("open");

  // What led here can be gone, and the focus with it, as after deleting the last
  // organization.
  useEffect(() => {
    if (isLoading || document.activeElement !== document.body) return;
    headingRef.current?.focus();
  }, [isLoading]);

  if (isLoading) return <Loading />;

  return (
    <div className="space-y-4">
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="mb-6 text-center text-2xl font-bold outline-none"
      >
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
                  aria-disabled={isActivating} // Keeps the focus, unlike `disabled`
                  onClick={() => {
                    if (!isActivating) switchOrganization.mutate(organization);
                  }}
                >
                  {getOrganizationLabel(organization, knownOrganizations)}
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {/* Outside the section, which goes with the last organization. */}
      <ErrorMessage error={switchOrganization.error} />
      {organizationsQuery.isError && (
        <RetryNotice
          query={organizationsQuery}
          label="Retry loading organizations"
          headingRef={headingRef}
        >
          Couldn’t refresh your organizations.
        </RetryNotice>
      )}

      {invitations.length > 0 && (
        <Section
          title="You’re invited"
          description="Open an invitation to join its organization."
        >
          <ul className="space-y-2">
            {invitations.map(({ id, organizationId, organizationName }) => (
              <li key={id}>
                <InvitationLink id={id} disabled={isActivating}>
                  {getOrganizationLabel(
                    { id: organizationId, name: organizationName },
                    knownOrganizations,
                  )}
                </InvitationLink>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* Not in the way of the form, because an invitation is optional. */}
      {(invitationsQuery.isPending || invitationsQuery.isError) && (
        <RetryNotice
          query={invitationsQuery}
          label="Retry checking for invitations"
          headingRef={headingRef}
        >
          Couldn’t check for invitations.
        </RetryNotice>
      )}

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
          isLocked={isActivating}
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
  focusOnMount,
}: {
  user: User;
  isLocked: boolean;
  focusOnMount: boolean;
}) {
  const id = useId();
  const [name, setName] = useState(user.name.trim());
  // Follows the user's name until edited.
  const [editedOrganizationName, setOrganizationName] = useState<string>();
  const suggestion = name.trim() && `${name.trim()}’s organization`;
  // `maxLength` limits only typing. Left empty rather than cut off.
  const organizationName =
    editedOrganizationName ??
    (suggestion.length > MAX_ORGANIZATION_NAME_LENGTH ? "" : suggestion);
  const isFocusingClickRef = useRef(false);
  // One for all attempts, also after a change of name: it identifies the
  // organization if a failed attempt created it, and so prevents a second one.
  const slugRef = useRef<string>(undefined);
  const queryClient = useQueryClient();
  const { mutateAsync: createOrganization } = useCreateOrganization(user.id);

  const submit = useMutation({
    mutationKey: activateOrganizationMutationKey(user.id), // Locks while saving the name too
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
    onError: (error) => {
      // Better Auth creates an organization before its owner, and the second write
      // can fail.
      if (isSlugTakenError(error)) slugRef.current = undefined;
      // The name can be refused because another tab changed the account.
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    },
  });

  return (
    <Section
      title="Set up your organization"
      description="Your work and billing belong to an organization. You can invite people to it later."
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (isLocked) return;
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
            {...notBlank}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-organization`}>Organization name</Label>
          <Input
            id={`${id}-organization`}
            className="h-11 sm:h-10"
            value={organizationName}
            onChange={(event) => setOrganizationName(event.target.value)}
            // Typing replaces the suggestion, but never a name the user typed.
            onFocus={({ currentTarget }) => {
              if (editedOrganizationName === undefined) currentTarget.select();
            }}
            onMouseDown={({ currentTarget }) => {
              isFocusingClickRef.current =
                currentTarget !== document.activeElement;
            }}
            // In Safari, the end of the click that gave the focus drops the
            // selection. The next click places the caret, to edit the suggestion.
            onMouseUp={(event) => {
              if (
                isFocusingClickRef.current &&
                editedOrganizationName === undefined
              ) {
                event.preventDefault();
              }
              isFocusingClickRef.current = false;
            }}
            placeholder="Acme Inc"
            autoComplete="organization"
            maxLength={MAX_ORGANIZATION_NAME_LENGTH}
            {...notBlank}
          />
        </div>
        <ErrorMessage error={submit.error} />
        <Button
          type="submit"
          size="lg"
          className="max-sm:h-11 aria-disabled:opacity-50"
          aria-disabled={isLocked} // Keeps the focus, unlike `disabled`
        >
          {submit.isPending ? "Creating..." : "Continue"}
        </Button>
      </form>
    </Section>
  );
}

// `required` alone accepts spaces. The browser says what is wrong.
const notBlank = {
  required: true,
  pattern: ".*\\S.*",
  title: "Enter at least one non-space character.",
};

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
        <ChevronRight className="ml-auto text-muted-foreground" />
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

function RetryNotice({
  query,
  label,
  headingRef,
  children,
}: {
  query: {
    isFetching: boolean;
    refetch: () => Promise<{ isError: boolean }>;
  };
  label: string;
  headingRef: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();

  async function retry(button: HTMLElement) {
    // The API refuses requests for a user who is no longer the one signed in,
    // which only the session can tell.
    void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    const { isError } = await query.refetch();
    // The button goes with the notice. Leave a focus that has moved on.
    const { activeElement, body } = document;
    if (!isError && (activeElement === button || activeElement === body)) {
      headingRef.current?.focus();
    }
  }

  return (
    <div className="flex items-center gap-3 text-sm">
      <p role="alert" className="flex-1 text-destructive">
        {children}
      </p>
      <Button
        variant="outline"
        className="max-sm:h-11 aria-disabled:opacity-50"
        aria-label={label}
        aria-disabled={query.isFetching}
        onClick={({ currentTarget }) => {
          if (!query.isFetching) void retry(currentTarget);
        }}
      >
        Retry
      </Button>
    </div>
  );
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
