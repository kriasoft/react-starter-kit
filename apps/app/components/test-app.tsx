/** @file Test setup: the whole app over a fake API, which starts afresh for each test. */

import { I18nProvider } from "@lingui/react";
import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import {
  type AnyRouter,
  createMemoryHistory,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, onTestFinished, vi } from "vitest";

import { NotFoundPage } from "#components/not-found";
import { i18n } from "#lib/i18n";
import type { Billing, PaidPlan, Subscription } from "#lib/queries/billing";
import { queryClient as appQueryClient } from "#lib/query";
import { routeTree } from "#lib/routeTree.gen";

// Hoisted, because the auth client captures `fetch` when it is imported
const fetchMock = vi.hoisted(() => {
  const mock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", mock);
  return mock;
});

// Vitest does not allow `export const` on a hoisted variable
export { fetchMock };

/** The bodies of the requests whose URL contains `path`. */
export const requestsTo = (path: string) =>
  fetchMock.mock.calls
    .filter(([input]) => String(input).includes(path))
    .map(([, init]) => JSON.parse(String(init?.body ?? "null")));

/** The `X-User-Id` header of each request whose URL contains `path`. */
export const userIdHeadersTo = (path: string) =>
  fetchMock.mock.calls
    .filter(([input]) => String(input).includes(path))
    .map(([, init]) => new Headers(init?.headers).get("X-User-Id"));

// Needs a real browser
vi.mock(import("#components/devtools"), () => ({ Devtools: () => null }));

type Offer = Extract<Billing, { enabled: true }>["offers"][number];

export interface Organization {
  id: string;
  name: string;
  slug: string;
  role: string;
  /** Someone else in it, so that each organization has its own roster. */
  colleague?: string;
  plan?: PaidPlan;
  /** Replaces parts of its active subscription, if it has a `plan`. */
  subscription?: Partial<Subscription>;
  hasUsedTrial?: boolean;
  /** Replaces what it can check out or switch to: the other plans, billed monthly. */
  offers?: Offer[];
}

export const acme: Organization = {
  id: "org_8f3k2m9xq4tz7a1c",
  name: "Acme Inc",
  slug: "acme",
  role: "owner",
  colleague: "Priya Shah",
  plan: "starter",
};
export const northwind: Organization = {
  id: "org_n4b6v8x1z3l5k7j9",
  name: "Northwind Labs",
  slug: "northwind",
  role: "member",
  colleague: "Dana Ortiz",
  plan: "pro",
};
export const alex = {
  id: "usr_1",
  name: "Alex Kim",
  email: "alex@example.com",
  emailVerified: true,
};
export const sam = {
  id: "usr_2",
  name: "Sam Lee",
  email: "sam@example.com",
  emailVerified: true,
};

export interface FakeMember {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: string;
}

export interface PendingInvitation {
  id: string;
  email: string;
  isUsable: boolean;
}

/** The organization that `/invite/harbor` is for. No user is in it yet. */
export const harbor: Organization = {
  id: "org_h1a2r3b4o5r6c7o8",
  name: "Harbor Co",
  slug: "harbor",
  role: "member",
  colleague: "Mia Wolf",
  plan: "pro",
};

/** As `listReceived` returns it. Only the one to `harbor` can be opened. */
export const invitationTo = ({ id, name, slug }: Organization) => ({
  id: `inv_${slug}`,
  organizationId: id,
  organizationName: name,
  organizationSlug: slug,
});

/** What the API keeps. */
export const server = {
  user: alex as typeof alex | null,
  /** The session's active organization, which the app has to ignore */
  activeId: null as string | null,
  organizations: [] as Organization[],
  /** Members of each organization, by organization ID. `rosterOf` fills it on create and join. */
  members: {} as Record<string, FakeMember[]>,
  /** Pending invitations of the organization the user manages. */
  pending: [] as PendingInvitation[],
  /** Address that `/invite/harbor` was sent to, or `null` once it is used. */
  invitedEmail: null as string | null,
  invitedRole: "member",
  /** Invitations the user can accept. See `invitationTo`. */
  received: [] as {
    id: string;
    organizationId: string;
    organizationName: string;
    organizationSlug: string;
  }[],
  /** Where a creation breaks off, after the writes that come before it */
  createFailsAt: undefined as "membership" | "hook" | "response" | undefined,
  /** Slugs of organizations whose owner could not be added */
  ownerlessSlugs: [] as string[],
  isBillingEnabled: true,
  /** Apps the user has connected through MCP */
  connections: [] as {
    id: string;
    clientName: string | null;
    organizationId: string;
    organizationName: string;
    organizationSlug: string;
    connectedAt: string;
  }[],
  /** Where an answer on the consent page leads */
  consentAnswer: "http://127.0.0.1:8090/callback?code=1",
  /** Answers instead of the server, by path; `undefined` falls through. */
  override: undefined as
    | ((path: string) => Response | undefined | Promise<Response | undefined>)
    | undefined,
};

/** The members an organization lists: Alex, then its colleague if it has one. */
export function rosterOf(org: Organization): FakeMember[] {
  const viewer: FakeMember = {
    id: `mem_${org.slug}_1`,
    userId: alex.id,
    name: alex.name,
    email: alex.email,
    role: org.role,
  };
  const colleague: FakeMember[] = org.colleague
    ? [
        {
          id: `mem_${org.slug}_2`,
          userId: `usr_${org.slug}`,
          name: org.colleague,
          email: `colleague@${org.slug}.example.com`,
          role: "member",
        },
      ]
    : [];
  return [viewer, ...colleague];
}

/** By who is in them, as `findOrganizationsForDeletion()` in the API does. */
function organizationsForDeletion() {
  const membersOf = ({ id }: Organization) => server.members[id] ?? [];
  return {
    blocking: server.organizations.filter(
      (org) =>
        org.role === "owner" &&
        membersOf(org).length > 1 &&
        membersOf(org).filter(({ role }) => role === "owner").length === 1,
    ),
    toDelete: server.organizations.filter((org) => membersOf(org).length === 1),
    hasSharedOrganizations: server.organizations.some(
      (org) => membersOf(org).length > 1,
    ),
  };
}

const timestamps = {
  createdAt: "2026-01-05T12:00:00.000Z",
  updatedAt: "2026-01-05T12:00:00.000Z",
};

export const failure = (
  status: number,
  code?: string,
  message = "Server error",
) => Response.json({ code, message }, { status });

const planLimits = {
  free: { members: 2 },
  starter: { members: 5 },
  pro: { members: 50 },
};

export const offerOf = (plan: PaidPlan, offer: Partial<Offer> = {}): Offer => ({
  plan,
  limits: planLimits[plan],
  intervals: ["month"],
  trialDays: null,
  wouldExceedMemberLimit: false,
  ...offer,
});

/** What the API answers. The type catches a changed response, not a changed rule. */
function billingOf(organization: Organization): Billing {
  if (!server.isBillingEnabled) return { enabled: false };

  const canManage = ["owner", "admin"].includes(organization.role);
  const subscription: Subscription | null = organization.plan
    ? {
        plan: organization.plan,
        status: "active",
        trialEnd: null,
        periodEnd: null,
        cancelAt: null,
        interval: "month",
        isChangeScheduled: false,
        endNow: null,
        ...organization.subscription,
      }
    : null;
  const isSuspended =
    subscription?.status === "unpaid" || subscription?.status === "paused";
  const plan = isSuspended ? "free" : (organization.plan ?? "free");
  const canSwitch =
    (subscription?.status === "active" ||
      subscription?.status === "trialing") &&
    !subscription.cancelAt &&
    !subscription.isChangeScheduled;
  const isTrialOffered = !subscription && !organization.hasUsedTrial;
  const {
    offers = [
      offerOf("starter"),
      offerOf("pro", { trialDays: isTrialOffered ? 14 : null }),
    ].filter((offer) => offer.plan !== subscription?.plan),
  } = organization;
  return {
    enabled: true,
    canManage,
    plan,
    limits: planLimits[plan],
    subscription,
    offers: !canManage || (subscription && !canSwitch) ? [] : offers,
  };
}

// Requests that are not about the signed-in user, or find out who it is
const withoutUser =
  /^\/(get-session|sign-|email-otp\/|api\/trpc\/(config|emailSuppression)\.)/;
/** Requests that do not say for which user they are, as `forUser()` does. */
let unnamed: string[] = [];
beforeEach(() => void (unnamed = []));
afterEach(() => expect(unnamed).toEqual([]));

async function respond(
  url: URL,
  headers: Headers,
  body: unknown,
): Promise<Response> {
  const path = url.pathname.replace("/api/auth", "");
  // Like the API. Before anything else, because the request has its cookie as
  // soon as it is sent.
  const expectedUser = headers.get("X-User-Id");
  if (server.user && expectedUser !== null && expectedUser !== server.user.id) {
    const message =
      "Another account is now signed in to this browser. Reload the page.";
    const reason = "ANOTHER_USER_SIGNED_IN";
    const data = { code: "CONFLICT", httpStatus: 409, reason };
    return path.startsWith("/api/trpc")
      ? Response.json([{ error: { code: -32009, message, data } }], {
          status: 409,
        })
      : failure(409, reason, message);
  }
  if (expectedUser === null && !withoutUser.test(path)) unnamed.push(path);
  const overridden = await server.override?.(path);
  if (overridden) return overridden;

  switch (path) {
    case "/get-session":
      return Response.json(
        server.user
          ? {
              // With dates, which the client turns into new objects each time
              user: { ...server.user, ...timestamps },
              session: {
                id: "ses_1",
                activeOrganizationId: server.activeId,
                expiresAt: "2030-01-05T12:00:00.000Z",
                ...timestamps,
              },
            }
          : null,
      );
    case "/update-user":
      if (!server.user) return failure(401);
      server.user = { ...server.user, ...(body as { name: string }) };
      return Response.json({ status: true });
    case "/passkey/list-user-passkeys":
      return Response.json([]);
    case "/organization/list":
      return Response.json(server.organizations);
    case "/organization/get-active-member-role": {
      const id = url.searchParams.get("organizationId");
      const found = server.organizations.find((o) => o.id === id);
      return found
        ? Response.json({ role: found.role })
        : failure(403, "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION");
    }
    case "/organization/create": {
      if (server.organizations.length >= 5) {
        return failure(
          403,
          "YOU_HAVE_REACHED_THE_MAXIMUM_NUMBER_OF_ORGANIZATIONS",
        );
      }
      const { name, slug } = body as { name: string; slug: string };
      if (
        server.ownerlessSlugs.includes(slug) ||
        server.organizations.some((o) => o.slug === slug)
      ) {
        return failure(400, "ORGANIZATION_ALREADY_EXISTS", "Already exists");
      }
      if (server.createFailsAt === "membership") {
        server.ownerlessSlugs.push(slug);
        return failure(500);
      }
      const id = `org_${server.organizations.length}`;
      const created = { id, name, slug, role: "owner" };
      server.organizations = [...server.organizations, created];
      server.members[id] = rosterOf(created);
      if (server.createFailsAt === "hook") return failure(500);
      if (server.createFailsAt === "response") {
        throw new TypeError("Failed to fetch");
      }
      return Response.json(created);
    }
    case "/organization/list-members": {
      const id = url.searchParams.get("organizationId");
      const found = server.organizations.find((o) => o.id === id);
      if (!found) {
        return failure(403, "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION", "No");
      }
      const roster = server.members[found.id] ?? [];
      // As the API: only a member may list the members
      if (!roster.some((member) => member.userId === server.user?.id)) {
        return failure(403, "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION", "No");
      }
      const members = roster.map((member) => ({
        id: member.id,
        role: member.role,
        userId: member.userId,
        organizationId: found.id,
        user: { id: member.userId, name: member.name, email: member.email },
      }));
      return Response.json({ members, total: members.length });
    }
    case "/organization/update-member-role": {
      const { memberId, role, organizationId } = body as {
        memberId: string;
        role: string;
        organizationId: string;
      };
      const list = server.members[organizationId] ?? [];
      const target = list.find((member) => member.id === memberId);
      if (!target) return failure(400, "MEMBER_NOT_FOUND", "Member not found");
      target.role = role;
      // The viewer's role is also what the invitations list checks
      const org = server.organizations.find((o) => o.id === organizationId);
      if (org && target.userId === server.user?.id) org.role = role;
      return Response.json({ member: target });
    }
    case "/organization/remove-member": {
      const { memberIdOrEmail, organizationId } = body as {
        memberIdOrEmail: string;
        organizationId: string;
      };
      const list = server.members[organizationId] ?? [];
      const target = list.find((member) => member.id === memberIdOrEmail);
      if (!target) return failure(400, "MEMBER_NOT_FOUND", "Member not found");
      server.members[organizationId] = list.filter((m) => m !== target);
      return Response.json({ member: target });
    }
    case "/organization/update": {
      const { organizationId, data } = body as {
        organizationId: string;
        data: { name?: string; slug?: string };
      };
      const found = server.organizations.find((o) => o.id === organizationId);
      if (!found || found.role === "member") {
        return failure(
          403,
          "YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_ORGANIZATION",
          "You are not allowed to update this organization",
        );
      }
      const other = server.organizations.find((o) => o.slug === data.slug);
      if (other && other !== found) {
        return failure(400, "ORGANIZATION_SLUG_ALREADY_TAKEN");
      }
      server.organizations = server.organizations.map((o) =>
        o === found ? { ...o, ...data } : o,
      );
      return Response.json({ ...found, ...data });
    }
    case "/organization/delete": {
      const { organizationId } = body as { organizationId: string };
      const found = server.organizations.find((o) => o.id === organizationId);
      if (!found) {
        return failure(
          400,
          "USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION",
          "User is not a member of the organization",
        );
      }
      if (found.role !== "owner") {
        return failure(
          403,
          "YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_ORGANIZATION",
          "You are not allowed to delete this organization",
        );
      }
      if (found.plan) {
        return server.isBillingEnabled
          ? failure(
              400,
              "ORGANIZATION_HAS_ACTIVE_SUBSCRIPTION",
              "Cannot delete organization with active subscription",
            )
          : failure(
              400,
              "BILLING_UNAVAILABLE",
              "Contact support to delete the workspace.",
            );
      }
      server.organizations = server.organizations.filter((o) => o !== found);
      return Response.json(found);
    }
    case "/organization/leave": {
      const { organizationId } = body as { organizationId: string };
      const list = server.members[organizationId] ?? [];
      const self = list.find((member) => member.userId === server.user?.id);
      if (!self) return failure(400, "MEMBER_NOT_FOUND", "Member not found");
      server.members[organizationId] = list.filter((m) => m !== self);
      server.organizations = server.organizations.filter(
        (o) => o.id !== organizationId,
      );
      return Response.json(self);
    }
    case "/api/trpc/invitation.listPending": {
      const input = JSON.parse(url.searchParams.get("input") ?? "{}");
      const { organizationId } = input[0];
      const role = server.organizations.find(
        (o) => o.id === organizationId,
      )?.role;
      if (!role) {
        const data = { code: "FORBIDDEN", httpStatus: 403 };
        return Response.json(
          [{ error: { code: -32003, message: "No", data } }],
          { status: 403 },
        );
      }
      const canManage = role !== "member";
      const invitations = canManage
        ? server.pending.map((invitation) => ({
            ...invitation,
            expiresAt: "2030-01-05T12:00:00.000Z",
          }))
        : [];
      return Response.json([{ result: { data: { canManage, invitations } } }]);
    }
    case "/api/trpc/invitation.listReceived":
      return Response.json([{ result: { data: server.received } }]);
    case "/organization/invite-member": {
      const { email, resend } = body as { email: string; resend: boolean };
      const found = server.pending.find((i) => i.email === email);
      if (found && !resend) {
        return failure(
          400,
          "USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION",
          "User is already invited to this organization",
        );
      }
      if (!found && resend) {
        return Response.json(
          { code: "INVITATION_NOT_PENDING", email, message: "Not pending" },
          { status: 400 },
        );
      }
      const invitation = {
        id: `inv_${email}`,
        email,
        isUsable: true,
      };
      server.pending = [
        invitation,
        ...server.pending.filter((i) => i !== found),
      ];
      return Response.json(invitation);
    }
    case "/organization/cancel-invitation": {
      const { invitationId } = body as { invitationId: string };
      server.pending = server.pending.filter((i) => i.id !== invitationId);
      return Response.json({ id: invitationId });
    }
    case "/organization/get-invitation":
    case "/organization/accept-invitation":
    case "/organization/reject-invitation": {
      if (!server.invitedEmail) {
        return failure(400, "INVITATION_NOT_FOUND", "Invitation not found");
      }
      if (server.invitedEmail !== server.user?.email) {
        return failure(403, "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION");
      }
      if (!server.user.emailVerified) {
        return failure(403, "EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION");
      }
      if (path === "/organization/get-invitation") {
        return Response.json({
          id: "inv_harbor",
          organizationId: harbor.id,
          organizationName: harbor.name,
          organizationSlug: harbor.slug,
          inviterEmail: "mia@example.com",
          role: server.invitedRole,
        });
      }
      server.invitedEmail = null;
      server.received = server.received.filter(({ id }) => id !== "inv_harbor");
      if (path === "/organization/accept-invitation") {
        server.organizations = [...server.organizations, harbor];
        server.members[harbor.id] = rosterOf(harbor);
      }
      return Response.json({ invitation: { id: "inv_harbor" } });
    }
    case "/oauth2/public-client":
      return url.searchParams.get("client_id") === "client_1"
        ? Response.json({ client_id: "client_1", client_name: "Helper" })
        : failure(404);
    case "/oauth2/consent":
      return Response.json({ redirect: true, url: server.consentAnswer });
    case "/api/trpc/mcp.listConnections":
      return Response.json([{ result: { data: server.connections } }]);
    case "/api/trpc/mcp.disconnect": {
      const { id } = (body as { 0: { id: string } })[0];
      server.connections = server.connections.filter((c) => c.id !== id);
      return Response.json([{ result: {} }]);
    }
    case "/api/trpc/config.socialProviders":
      return Response.json([{ result: { data: [] } }]);
    case "/email-otp/send-verification-otp":
      return Response.json({ success: true });
    case "/sign-in/email-otp":
      server.user = alex;
      return Response.json({ token: "token", user: alex });
    case "/api/trpc/account.deletionPreview":
      return Response.json([{ result: { data: organizationsForDeletion() } }]);
    case "/delete-user": {
      const confirmed = headers.get("X-Confirmed-Organizations")?.split(",");
      const { blocking, toDelete } = organizationsForDeletion();
      if (blocking.length > 0) return failure(400, "SOLE_OWNER", "Sole owner");
      if (!toDelete.every(({ id }) => confirmed?.includes(id))) {
        return failure(409, "ORGANIZATIONS_CHANGED", "Check the list");
      }
      const paid = toDelete.find(({ plan }) => plan);
      if (paid) {
        return Response.json(
          {
            code: "ORGANIZATION_HAS_ACTIVE_SUBSCRIPTION",
            message: "Cannot delete organization with active subscription",
            organizationId: paid.id,
          },
          { status: 400 },
        );
      }
      server.user = null;
      return Response.json({ success: true, message: "User deleted" });
    }
    case "/sign-out":
      server.user = null;
      return Response.json({ success: true });
    case "/api/trpc/billing.subscription": {
      const input = JSON.parse(url.searchParams.get("input") ?? "{}");
      const { organizationId } = input[0];
      const found = server.organizations.find((o) => o.id === organizationId);
      if (!found) {
        const data = { code: "FORBIDDEN", httpStatus: 403 };
        return Response.json(
          [{ error: { code: -32003, message: "No", data } }],
          {
            status: 403,
          },
        );
      }
      return Response.json([{ result: { data: billingOf(found) } }]);
    }
    case "/api/trpc/billing.end": {
      const { organizationId, stripeSubscriptionId, expectedCancelAt } = (
        body as {
          0: {
            organizationId: string;
            stripeSubscriptionId: string;
            expectedCancelAt: string;
          };
        }
      )[0];
      const found = server.organizations.find((o) => o.id === organizationId);
      const billing = found && billingOf(found);
      const endNow = billing?.enabled ? billing.subscription?.endNow : null;
      if (
        endNow?.stripeSubscriptionId !== stripeSubscriptionId ||
        endNow.expectedCancelAt !== expectedCancelAt
      ) {
        const data = {
          code: "PRECONDITION_FAILED",
          httpStatus: 412,
          reason: "SUBSCRIPTION_NOT_ENDABLE",
        };
        const message = "Not settled";
        return Response.json([{ error: { code: -32012, message, data } }], {
          status: 412,
        });
      }
      server.organizations = server.organizations.map((o) =>
        o === found ? { ...o, plan: undefined, subscription: undefined } : o,
      );
      return Response.json([{ result: {} }]);
    }
  }
  throw new Error(`Unexpected request: ${url}`);
}

/** tRPC sends the queries of one render together. Each is answered on its own. */
async function respondToBatch(url: URL, headers: Headers): Promise<Response> {
  const prefix = "/api/trpc/";
  const input = JSON.parse(url.searchParams.get("input") ?? "{}");
  const responses = await Promise.all(
    url.pathname
      .slice(prefix.length)
      .split(",")
      .map((procedure, index) => {
        const single = new URL(`${prefix}${procedure}`, url);
        single.searchParams.set("input", JSON.stringify({ 0: input[index] }));
        return respond(single, headers, undefined);
      }),
  );
  const results: unknown[] = [];
  for (const response of responses) {
    const body: unknown = await response.clone().json();
    // The server failed as a whole, so there are no results to combine
    if (!Array.isArray(body)) return response;
    results.push(...body);
  }
  const statuses = new Set(responses.map(({ status }) => status));
  return Response.json(results, {
    status: statuses.size === 1 ? responses[0].status : 207,
  });
}

const consoleError = console.error;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  Object.assign(server, {
    user: alex,
    activeId: null,
    // Copies: the role update changes the viewer's role in place
    organizations: [{ ...northwind }, { ...acme }],
    members: Object.fromEntries(
      [acme, northwind].map((org) => [org.id, rosterOf(org)]),
    ),
    pending: [],
    invitedEmail: alex.email,
    invitedRole: "member",
    received: [],
    createFailsAt: undefined,
    ownerlessSlugs: [],
    isBillingEnabled: true,
    connections: [],
    consentAnswer: "http://127.0.0.1:8090/callback?code=1",
    override: undefined,
  });
  fetchMock.mockImplementation(async (input, init) => {
    const url = new URL(
      input instanceof Request ? input.url : input,
      window.location.origin,
    );
    const headers = new Headers(init?.headers);
    if (url.pathname.includes(",")) return respondToBatch(url, headers);
    return respond(
      url,
      headers,
      init?.body ? JSON.parse(String(init.body)) : undefined,
    );
  });
  // Many tests make a mutation fail. Anything else logged is worth seeing.
  vi.spyOn(console, "error").mockImplementation((...args) => {
    if (args[0] !== "Mutation failed:") consoleError(...args);
  });
});

export async function renderApp(path = "/acme/settings/members") {
  const defaults = appQueryClient.getDefaultOptions();
  const queryClient = new QueryClient({
    defaultOptions: {
      ...defaults,
      // Without the backoff
      queries: { ...defaults.queries, retryDelay: 0 },
    },
  });
  const router = createRouter({
    routeTree,
    context: { queryClient },
    defaultNotFoundComponent: NotFoundPage,
    notFoundMode: "root",
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <I18nProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
  await screen.findByRole("heading", { level: 1 });
  return { queryClient, router, user: userEvent.setup() };
}

export const findSwitcher = (current: string) =>
  screen.findByRole("button", {
    name: `Switch workspace, current: ${current}`,
  });

export const expectAnnouncement = (text: string) =>
  waitFor(() =>
    expect(
      screen.getAllByRole("status").map((element) => element.textContent),
    ).toContain(text),
  );

export function goOffline() {
  onlineManager.setOnline(false);
  onTestFinished(() => onlineManager.setOnline(true));
  server.override = () => {
    throw new TypeError("Failed to fetch");
  };
}

export function goOnline() {
  server.override = undefined;
  act(() => onlineManager.setOnline(true));
}

/** Holds back requests to a path until the returned function is called. */
export function hold(path: string) {
  const gate = Promise.withResolvers<undefined>();
  server.override = (requested) =>
    requested === path ? gate.promise : undefined;
  return () => gate.resolve(undefined);
}

/**
 * Starts to open the Members page of an organization, and holds it back as if its
 * code were loading. The returned function lets it open.
 */
export function startOpeningMembers(router: AnyRouter, { slug }: Organization) {
  const { options } =
    router.routesById["/(app)/$organizationSlug/settings/members"];
  const gate = Promise.withResolvers<undefined>();
  options.loader = () => gate.promise;
  onTestFinished(() => void delete options.loader);
  act(
    () =>
      void router.navigate({
        to: "/$organizationSlug/settings/members",
        params: { organizationSlug: slug },
      }),
  );
  return () => gate.resolve(undefined);
}

export async function pickWorkspace(
  user: ReturnType<typeof userEvent.setup>,
  current: string,
  item: string,
) {
  await user.click(await findSwitcher(current));
  await user.click(await screen.findByRole("menuitemradio", { name: item }));
}

/** As when the user comes back to this browser tab. */
export function returnToTab() {
  act(() => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
}

/** Gives late answers time to arrive, before checking that they changed nothing. */
export const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
