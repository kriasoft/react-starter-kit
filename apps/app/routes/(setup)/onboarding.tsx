import { MAX_ORGANIZATION_NAME_LENGTH } from "@repo/core";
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

import { DeleteAccountDialog } from "#components/account";
import { SignInAgain } from "#components/auth";
import { OrganizationSlugField } from "#components/organization";
import type { User } from "#lib/auth";
import { authConfig } from "#lib/auth-config";
import { canEnterApp, hasOrganization } from "#lib/guards";
import { getOrganizationLabel } from "#lib/organization-names";
import { suggestOrganizationSlug } from "#lib/organization-slug";
import { useReceivedInvitationsQuery } from "#lib/queries/invitation";
import {
  getSlugErrorMessage,
  useCreateOrganization,
  useOrganizationsQuery,
} from "#lib/queries/organization";
import {
  sessionQueryKey,
  updateUserName,
  useSessionQuery,
} from "#lib/queries/session";

// Where the guard of `(app)` sends users without an organization. This guard applies
// the same rule, so the two cannot redirect to each other forever.
export const Route = createFileRoute("/(setup)/onboarding")({
  staticData: { title: "Get started" },
  beforeLoad: async (args) => {
    if (await hasOrganization(args)) throw redirect({ to: "/" });
  },
  component: Onboarding,
});

function Onboarding() {
  const { data: session } = useSessionQuery();
  const { data: organizations, error } = useOrganizationsQuery(
    session?.user.id,
  );
  const router = useRouter();
  const canLeave = canEnterApp(organizations);

  // The form has worked, another tab was faster, or a refetch found that a failed
  // attempt had worked. The guard then opens the organization.
  useEffect(() => {
    if (canLeave) void router.invalidate();
  }, [canLeave, router]);

  // Another tab changed the account, and the new list did not load.
  if (error && !organizations) throw error;
  if (!session || !organizations) return <Loading />;
  if (session.user.isAnonymous) return <GuestNotice />;

  // Keyed, so that a draft does not outlive its user.
  return <OnboardingOptions key={session.user.id} user={session.user} />;
}

function OnboardingOptions({ user }: { user: User }) {
  const invitationsQuery = useReceivedInvitationsQuery(user.id);
  const organizationsQuery = useOrganizationsQuery(user.id);
  const invitations = (invitationsQuery.data ?? []).map((invitation) => ({
    id: invitation.id,
    organization: {
      id: invitation.organizationId,
      name: invitation.organizationName,
      slug: invitation.organizationSlug,
    },
  }));
  // All that are named here, to tell apart equal names
  const invitedOrganizations = invitations.map((i) => i.organization);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Not while retrying, which would drop a draft.
  const isLoading =
    invitationsQuery.isPending && invitationsQuery.errorUpdateCount === 0;
  // Once open it stays open, so that a refetch cannot drop a draft.
  const [form, setForm] = useState<"closed" | "open" | "requested">("closed");
  if (!isLoading && invitations.length === 0 && form === "closed") {
    setForm("open");
  }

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
            {invitations.map(({ id, organization }) => (
              <li key={id}>
                <InvitationLink id={id}>
                  {getOrganizationLabel(organization, invitedOrganizations)}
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

      {/* For whoever followed a colleague's link, or signed in to the wrong account */}
      <p className="px-3 text-center text-sm wrap-anywhere text-muted-foreground">
        To join {invitations.length > 0 ? "another" : "an existing"}{" "}
        organization, ask to be invited as {user.email}, the address you’re
        signed in with.
      </p>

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
          // The button that had the focus is gone.
          focusOnMount={form === "requested"}
        />
      )}

      {/* Settings need an organization, so after deleting the last one, the account
          could not be deleted there */}
      <DeleteAccountDialog user={user}>
        <Button
          variant="ghost"
          className="w-full text-muted-foreground max-sm:h-11"
        >
          Delete account
        </Button>
      </DeleteAccountDialog>
    </div>
  );
}

function CreateForm({
  user,
  focusOnMount,
}: {
  user: User;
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
  // Follows the organization's name until edited or sent.
  const [editedSlug, setEditedSlug] = useState<string>();
  // Nothing to suggest from "東京’s organization", or everyone whose name has no
  // Latin letters would start from "s-organization".
  const canSuggestSlug =
    editedOrganizationName !== undefined ||
    suggestOrganizationSlug(name) !== "";
  const slug =
    editedSlug ??
    (canSuggestSlug ? suggestOrganizationSlug(organizationName) : "");
  const isFocusingClickRef = useRef(false);
  const queryClient = useQueryClient();
  const { mutateAsync: createOrganization } = useCreateOrganization(user.id);

  const submit = useMutation({
    mutationFn: async (input: {
      name: string;
      organizationName: string;
      slug: string;
    }) => {
      // First, so that a reload after a failure still has it. Also when it looks
      // unchanged: the session can predate the name saved by a failed attempt.
      await updateUserName(queryClient, user.id, input.name);
      await createOrganization({
        name: input.organizationName,
        slug: input.slug,
      });
    },
    // After a refusal too: another tab can have changed the account
    onSettled: () =>
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey }),
  });
  const slugError = getSlugErrorMessage(submit.error, submit.variables?.slug);
  // Until the guard has opened the organization
  const isLocked = submit.isPending || submit.isSuccess;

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
          setEditedSlug(slug); // By which a retry finds what a failed attempt created
          submit.mutate({
            name: name.trim(),
            organizationName: organizationName.trim(),
            slug,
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
            readOnly={isLocked}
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
            readOnly={isLocked}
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
        <OrganizationSlugField
          value={slug}
          onChange={setEditedSlug}
          submitted={submit.variables?.slug}
          error={slugError}
          readOnly={isLocked}
        />
        {!slugError && <ErrorMessage error={submit.error} />}
        <Button
          type="submit"
          size="lg"
          className="max-sm:h-11 aria-disabled:opacity-50"
          aria-disabled={isLocked} // Keeps the focus, unlike `disabled`
        >
          {isLocked ? "Creating..." : "Continue"}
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

function InvitationLink({ id, children }: { id: string; children: ReactNode }) {
  return (
    <Button
      asChild
      variant="outline"
      size="lg"
      className="h-auto min-h-11 w-full justify-start py-2 wrap-anywhere whitespace-normal"
    >
      <Link to="/invite/$invitationId" params={{ invitationId: id }}>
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
