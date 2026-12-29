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
import { type ReactNode, useId, useState } from "react";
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
  offline_access: "Stay connected until you disconnect it",
};

// Where the API sends the user of an AI assistant that wants to connect. Behind the
// layout's guard, which leads through the login page and back.
export const Route = createFileRoute("/(setup)/oauth/consent")({
  staticData: { title: "Connect an application" },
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
  const redirectUri = URL.parse(params.get("redirect_uri") ?? "");
  const scopes = (params.get("scope") ?? "").split(" ").filter(Boolean);

  const client = useOAuthClientQuery(params.get("client_id"), userId);
  const organizations = useOrganizationsQuery(userId);
  const answer = useAnswerConsent(userId, request);
  const [picked, setPicked] = useState<string>();

  if (
    !params.has("sig") ||
    !redirectUri ||
    getErrorStatus(client.error) === 404
  ) {
    return (
      <Notice
        title="This link is not valid"
        description="Go back to the application and connect again."
      />
    );
  }
  // The layout offers a retry
  if (client.error && !client.data) throw client.error;
  if (organizations.error && !organizations.data) throw organizations.error;
  if (!client.data || !organizations.data) {
    return (
      <>
        <h1 className="sr-only">Connect an application</h1>
        <p className="text-sm text-muted-foreground">Loading...</p>
      </>
    );
  }

  const list = sortOrganizations(organizations.data);
  if (list.length === 0) {
    return (
      <Notice
        title="You need an organization first"
        description={`${client.data.name} connects to one organization. Create or join one, then connect again.`}
      >
        <Button asChild size="lg" className="max-sm:h-11">
          <Link to="/">Continue</Link>
        </Button>
      </Notice>
    );
  }
  // Without a default among several, which would be easy to approve by mistake
  const organizationId = list.some((o) => o.id === picked)
    ? picked
    : list.length === 1
      ? list[0].id
      : undefined;
  // Also after success, while the browser leaves
  const isLocked = answer.isPending || answer.isSuccess;
  // The provider's answers to a request that has expired or was changed
  const isStale = [400, 401].includes(getErrorStatus(answer.error) ?? 0);

  return (
    <Notice
      title={`Connect ${client.data.name}`}
      description={`It will act for you, ${userEmail}, in the organization you choose. The name is its own claim: connect it only if you started this.`}
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (isLocked || !organizationId) return;
          answer.mutate({ accept: true, organizationId });
        }}
      >
        <div className="space-y-2">
          <p id={`${id}-organization`} className="text-sm font-medium">
            Organization
          </p>
          <RadioGroup
            aria-labelledby={`${id}-organization`}
            value={organizationId ?? ""}
            onValueChange={setPicked}
          >
            {list.map((organization) => (
              <div key={organization.id} className="flex items-center gap-2">
                <RadioGroupItem
                  id={`${id}-${organization.id}`}
                  value={organization.id}
                />
                <Label
                  htmlFor={`${id}-${organization.id}`}
                  className="min-w-0 wrap-anywhere max-sm:py-2"
                >
                  {getOrganizationLabel(organization, list)}
                </Label>
              </div>
            ))}
          </RadioGroup>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">It will be able to</p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {scopes.map((scope) => (
              <li key={scope}>{SCOPE_LABELS[scope] ?? scope}</li>
            ))}
          </ul>
        </div>

        <p className="text-sm wrap-anywhere text-muted-foreground">
          You’ll go back to {redirectUri.host}. You can disconnect it at any
          time in your account settings.
        </p>

        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            size="lg"
            className="max-sm:h-11 aria-disabled:opacity-50"
            aria-disabled={isLocked || !organizationId}
          >
            {isLocked && answer.variables?.accept ? "Connecting..." : "Connect"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="max-sm:h-11 aria-disabled:opacity-50"
            aria-disabled={isLocked}
            onClick={() => {
              if (!isLocked) answer.mutate({ accept: false });
            }}
          >
            Cancel
          </Button>
        </div>
        {answer.error && (
          <p role="alert" className="text-sm text-destructive">
            {isStale
              ? "This request is no longer valid. Go back to the application and connect again."
              : answer.error.message || "Something went wrong."}
          </p>
        )}
      </form>
    </Notice>
  );
}

function Notice({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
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
      {children && <CardContent>{children}</CardContent>}
    </Card>
  );
}
