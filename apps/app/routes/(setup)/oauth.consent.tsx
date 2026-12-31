import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Label,
  RadioGroup,
  RadioGroupItem,
} from "@repo/ui";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";
import { z } from "zod";

import { getErrorStatus } from "#lib/errors";
import {
  getOrganizationLabel,
  sortOrganizations,
} from "#lib/organization-names";
import { useAnswerConsent, useOAuthClientQuery } from "#lib/queries/mcp";
import { useOrganizationsQuery } from "#lib/queries/organization";
import { useSessionQuery } from "#lib/queries/session";

/** What each scope of `mcp/oauth.ts` in the API means to the user. */
const SCOPE_LABELS: Record<string, string> = {
  "invitations:read":
    "See whether you can invite people, and how many places are free",
  offline_access: "Keep this access without asking you each time",
};

// Where the API sends the browser when an app, such as an assistant, asks for access.
// The layout's guard leads through the login page and back.
export const Route = createFileRoute("/(setup)/oauth/consent")({
  staticData: { title: "Connect an app" },
  validateSearch: z.object({
    /** The signed query of the authorization request, as one opaque value */
    request: z.string().catch(""),
  }),
  component: Consent,
});

function Consent() {
  const { request } = Route.useSearch();
  const { data: session } = useSessionQuery();

  // Keyed, so that a choice does not outlive its request or user
  return (
    <ConsentForm
      key={`${session?.user.id}:${request}`}
      request={request}
      userId={session?.user.id}
      userEmail={session?.user.email}
    />
  );
}

function ConsentForm({
  request,
  userId,
  userEmail,
}: {
  request: string;
  userId: string | undefined;
  userEmail: string | undefined;
}) {
  const id = useId();
  // Only shown. A changed query fails the API's check of its signature.
  const params = new URLSearchParams(request);
  const redirectHost = getHost(params.get("redirect_uri") ?? "");
  const scopes = (params.get("scope") ?? "").split(" ").filter(Boolean);

  const client = useOAuthClientQuery(params.get("client_id"), userId);
  const organizations = useOrganizationsQuery(userId);
  const answer = useAnswerConsent(userId, request);
  const [picked, setPicked] = useState<string>();
  const [isMissing, setIsMissing] = useState(false);
  const groupRef = useRef<HTMLDivElement>(null);

  // Back from the app can restore the page as it was left, with its buttons busy
  const handlePageShow = useEffectEvent(
    ({ persisted }: PageTransitionEvent) => {
      if (persisted) answer.reset();
    },
  );
  useEffect(() => {
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  if (
    !params.has("sig") ||
    !params.get("client_id") ||
    !redirectHost ||
    getErrorStatus(client.error) === 404
  ) {
    return (
      <Notice
        title="This link is not valid"
        description="Go back to the app you came from and connect again."
      >
        <div className={actionsClass}>
          <Button asChild size="lg" className="max-sm:h-11">
            <Link to="/">Continue</Link>
          </Button>
        </div>
      </Notice>
    );
  }
  // The layout offers a retry
  if (client.error && !client.data) throw client.error;
  if (organizations.error && !organizations.data) throw organizations.error;
  if (!client.data || !organizations.data) {
    return (
      <>
        <h1 className="sr-only">Connect an app</h1>
        <p className="text-sm text-muted-foreground">Loading...</p>
      </>
    );
  }

  const list = sortOrganizations(organizations.data);
  // Also after success, while the browser leaves
  const isLocked = answer.isPending || answer.isSuccess;
  // The provider's answers to a request that has expired or was changed
  const isStale = [400, 401].includes(getErrorStatus(answer.error) ?? 0);

  const cancelButton = (
    <Button
      type="button"
      variant="outline"
      size="lg"
      className={buttonClass}
      aria-disabled={isLocked} // Keeps the focus, unlike `disabled`
      onClick={() => {
        if (isLocked) return;
        setIsMissing(false);
        answer.mutate({ accept: false });
      }}
    >
      {isLocked && !answer.variables?.accept ? "Canceling..." : "Cancel"}
    </Button>
  );
  const answerError = answer.error && (
    <p role="alert" className="text-sm text-destructive">
      {isStale
        ? "This request is no longer valid. Go back to the app you came from and connect again."
        : answer.error.message || "Something went wrong."}
    </p>
  );

  if (list.length === 0) {
    return (
      <Notice
        title="You need a workspace first"
        description={`${client.data.name} connects to one workspace. Create or join one, then connect again.`}
      >
        <div className={actionsClass}>
          <Button asChild size="lg" className="max-sm:h-11">
            <Link to="/">Set up a workspace</Link>
          </Button>
          {cancelButton}
        </div>
        {answerError}
      </Notice>
    );
  }
  // Not in place of a pick that is gone, as after leaving that workspace elsewhere
  const only =
    list.length === 1 && (!picked || picked === list[0].id)
      ? list[0]
      : undefined;
  // No default among several, which would be easy to approve by mistake
  const organizationId = only?.id ?? list.find((o) => o.id === picked)?.id;

  return (
    <Notice
      title={`Connect ${client.data.name} to ${import.meta.env.VITE_APP_NAME}`}
      description={
        <>
          You’re signed in as{" "}
          <Unbroken>
            <Strong>{userEmail}</Strong>.
          </Unbroken>{" "}
          The app gets access{" "}
          {only ? (
            <>
              to <Strong>{getOrganizationLabel(only, list)}</Strong> only
            </>
          ) : (
            "only to the workspace you choose"
          )}
          .
        </>
      }
    >
      <form
        className="space-y-4"
        noValidate // The browser would point at a hidden radio input
        onSubmit={(event) => {
          event.preventDefault();
          if (isLocked) return;
          if (!organizationId) {
            answer.reset();
            setIsMissing(true);
            groupRef.current?.querySelector("button")?.focus();
            return;
          }
          setPicked(organizationId); // An only one can be gone before a retry
          answer.mutate({ accept: true, organizationId });
        }}
      >
        {!only && (
          <div className="space-y-2">
            <p id={`${id}-workspace`} className="text-sm font-medium">
              Workspace
            </p>
            <RadioGroup
              ref={groupRef}
              required
              aria-labelledby={`${id}-workspace`}
              aria-describedby={isMissing ? `${id}-missing` : undefined}
              aria-invalid={isMissing || undefined}
              className="group gap-2"
              value={organizationId ?? ""}
              onValueChange={(value) => {
                if (isLocked) return; // The answer is already on its way
                setPicked(value);
                setIsMissing(false);
              }}
            >
              {list.map((organization) => (
                <Label
                  key={organization.id}
                  className="min-h-11 cursor-pointer items-start gap-3 rounded-md border p-3 leading-snug font-normal hover:bg-accent/50 group-aria-invalid:border-destructive has-data-[state=checked]:border-primary has-data-[state=checked]:bg-accent"
                >
                  <RadioGroupItem value={organization.id} className="mt-px" />
                  <span className="min-w-0 wrap-anywhere">
                    {getOrganizationLabel(organization, list)}
                  </span>
                </Label>
              ))}
            </RadioGroup>
            {isMissing && (
              <p
                id={`${id}-missing`}
                role="alert"
                className="text-sm text-destructive"
              >
                Choose a workspace to connect.
              </p>
            )}
          </div>
        )}

        <div className="space-y-2">
          <p className="text-sm font-medium">It will be able to</p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {scopes.map((scope) => (
              <li key={scope}>{SCOPE_LABELS[scope] ?? scope}</li>
            ))}
          </ul>
        </div>

        <p className="text-sm wrap-anywhere text-muted-foreground">
          You’ll go back to{" "}
          <Unbroken>
            <Strong>{redirectHost}</Strong>.
          </Unbroken>{" "}
          You can disconnect it at any time in Settings → Account → Connected
          apps.
        </p>
        <p className="text-sm">
          Connect it only if you started this. Another app could be using its
          name.
        </p>

        <div className={actionsClass}>
          <Button
            type="submit"
            size="lg"
            className={buttonClass}
            aria-disabled={isLocked}
          >
            {isLocked && answer.variables?.accept ? "Connecting..." : "Connect"}
          </Button>
          {cancelButton}
        </div>
        {answerError}
      </form>
    </Notice>
  );
}

/** Not with `URL.parse()`, which some browsers that Vite builds for do not have. */
function getHost(url: string): string | undefined {
  try {
    return new URL(url).host;
  } catch {
    return undefined;
  }
}

const actionsClass = "flex flex-wrap gap-2 max-sm:flex-col";
const buttonClass =
  "max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

/** Stands out in muted text. */
const Strong = ({ children }: { children: ReactNode }) => (
  <span className="font-medium text-foreground">{children}</span>
);

/**
 * For an address, which breaks only if it is longer than a line. Put the punctuation
 * after it inside too, or that could end up on a line of its own.
 */
const Unbroken = ({ children }: { children: ReactNode }) => (
  <span className="inline-block max-w-full">{children}</span>
);

function Notice({
  title,
  description,
  children,
}: {
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl leading-tight wrap-anywhere">
          <h1>{title}</h1>
        </CardTitle>
        <CardDescription className="wrap-anywhere">
          {description}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}
