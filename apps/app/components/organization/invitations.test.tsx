/** @file Inviting people on the Members page, and answering an invitation link. */

import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import {
  acme,
  alex,
  failure,
  findSwitcher,
  harbor,
  hold,
  northwind,
  renderApp,
  requestsTo,
  returnToTab,
  rosterOf,
  sam,
  server,
  settle,
  startOpeningMembers,
  userIdHeadersTo,
} from "#components/test-app";
import {
  invitationQueryOptions,
  pendingInvitationsQueryKey,
} from "#lib/queries/invitation";

/** What the plan's limit is compared with, and the limit itself. */
const limitSources = [
  "/organization/list-members",
  "/api/trpc/billing.subscription",
];

/** Fails only this procedure of a tRPC batch, while `failure` fails all of them. */
function serverError(path: string) {
  if (!path.startsWith("/api/trpc")) return failure(500);
  const data = { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 };
  const error = { code: -32603, message: "Server error", data };
  return Response.json([{ error }], { status: 500 });
}

/** Fails the next request to a path, and holds back its retry until released. */
function failThenHold(failing: string) {
  const gate = Promise.withResolvers<undefined>();
  let hasFailed = false;
  server.override = (path) => {
    if (path !== failing) return undefined;
    if (hasFailed) return gate.promise;
    hasFailed = true;
    return serverError(path);
  };
  return () => gate.resolve(undefined);
}

describe("on the Members page", () => {
  it("invites someone as a member, without claiming that the email was sent", async () => {
    const { user } = await renderApp();
    const input = await screen.findByRole("textbox", { name: "Email address" });
    await user.type(input, " Jane@Example.com{Enter}");

    const list = await screen.findByRole("list", {
      name: "Pending invitations",
    });
    expect(within(list).getByText("jane@example.com")).toBeVisible();
    expect(requestsTo("/invite-member")).toMatchObject([
      {
        email: "jane@example.com",
        role: "member",
        resend: false,
        organizationId: acme.id,
      },
    ]);
    expect(userIdHeadersTo("/invite-member")).toEqual([alex.id]);
    expect(input).toHaveValue("");
    expect(input).toHaveFocus();
    const message = screen.getByText(/^jane@example.com is invited/);
    expect(message).not.toHaveTextContent(/sent/);
  });

  it("keeps the address after a refusal, and says why", async () => {
    server.pending = [
      { id: "inv_1", email: "jane@example.com", isUsable: true },
    ];
    const { user } = await renderApp();
    const input = await screen.findByRole("textbox", { name: "Email address" });
    await user.type(input, "jane@example.com{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "User is already invited to this organization",
    );
    expect(input).toHaveValue("jane@example.com");
  });

  it("resends an invitation whose link no longer works", async () => {
    server.pending = [
      { id: "inv_1", email: "jane@example.com", isUsable: false },
    ];
    const { user } = await renderApp();
    await screen.findByText(/^The link no longer works/);
    const button = screen.getByRole("button", {
      name: "Resend invitation to jane@example.com",
    });
    await user.click(button);

    await screen.findByText(/^Expires on/);
    expect(button).toHaveFocus();
    expect(requestsTo("/invite-member")).toMatchObject([
      { email: "jane@example.com", resend: true },
    ]);
  });

  it("does not invite again from an outdated list", async () => {
    server.pending = [
      { id: "inv_1", email: "jane@example.com", isUsable: true },
    ];
    const { user } = await renderApp();
    const button = await screen.findByRole("button", { name: /^Resend/ });
    server.pending = []; // Declined, or canceled by someone else
    await user.click(button);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No longer pending",
    );
    await waitFor(() => expect(button).not.toBeInTheDocument());
    expect(server.pending).toEqual([]);
  });

  it("cancels an invitation and moves the focus off the removed row", async () => {
    server.pending = [
      { id: "inv_1", email: "jane@example.com", isUsable: true },
    ];
    const { user } = await renderApp();
    await user.click(
      await screen.findByRole("button", {
        name: "Cancel invitation to jane@example.com",
      }),
    );

    await screen.findByText("Invitation to jane@example.com canceled.");
    expect(
      screen.queryByRole("list", { name: "Pending invitations" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Invitations" })).toHaveFocus();
    expect(userIdHeadersTo("/cancel-invitation")).toEqual([alex.id]);
  });

  it("moves the focus off a row that someone else removed", async () => {
    server.pending = [
      { id: "inv_1", email: "jane@example.com", isUsable: true },
    ];
    await renderApp();
    const button = await screen.findByRole("button", { name: /^Cancel/ });
    act(() => button.focus());
    server.pending = [];
    returnToTab();
    await waitFor(() => expect(button).not.toBeInTheDocument());
    expect(screen.getByRole("heading", { name: "Invitations" })).toHaveFocus();
  });

  it("replaces the form when the last place is taken, and brings it back", async () => {
    server.pending = [1, 2].map((n) => ({
      id: `inv_${n}`,
      email: `pending-${n}@example.com`,
      isUsable: true,
    }));
    const { user } = await renderApp();
    expect(await screen.findByText("2 of 5 members")).toBeVisible();
    const input = await screen.findByRole("textbox", { name: "Email address" });
    await waitFor(() =>
      expect(input).toHaveAccessibleDescription(
        "Invite people to Acme Inc as members. 1 of 5 places left, counting pending invitations.",
      ),
    );
    await user.type(input, "jane@example.com{Enter}");

    expect(
      await screen.findByText(
        "The plan includes 5 members, and you have 2, plus 3 pending invitations. You can invite people once there’s a free place on your plan.",
      ),
    ).toBeVisible();
    expect(input).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Invitations" })).toHaveFocus();
    const confirmation = screen.getByText(/^jane@example.com is invited/);
    expect(confirmation).toBeVisible();
    const link = screen.getByRole("link", { name: "Go to billing" });
    expect(link).toHaveAttribute("href", "/acme/settings/billing");
    // Read first, or the invite would seem refused
    expect(confirmation.compareDocumentPosition(link)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    // Each already holds its place
    expect(screen.getAllByRole("button", { name: /^Resend/ })).toHaveLength(3);

    await user.click(
      screen.getByRole("button", {
        name: "Cancel invitation to jane@example.com",
      }),
    );
    expect(
      await screen.findByRole("textbox", { name: "Email address" }),
    ).toBeVisible();
  });

  it("links to its own billing while another organization is opening", async () => {
    server.organizations = [northwind, { ...acme, plan: undefined }];
    const { router } = await renderApp();
    const link = await screen.findByRole("link", { name: "Go to billing" });
    const open = startOpeningMembers(router, northwind);
    expect(link).toHaveAttribute("href", "/acme/settings/billing");
    open();
    await screen.findByText("Dana Ortiz");
  });

  it("confirms an invite without waiting for the roster", async () => {
    const { user } = await renderApp();
    const input = await screen.findByRole("textbox", { name: "Email address" });
    const release = hold("/organization/list-members");
    const loaded = requestsTo("/organization/list-members").length;
    await user.type(input, "jane@example.com{Enter}");
    expect(
      await screen.findByText(/^jane@example.com is invited/),
    ).toBeVisible();
    // Under way, and held back
    expect(requestsTo("/organization/list-members")).toHaveLength(loaded + 1);
    release();
  });

  it("takes no other address until the list shows whether a place is left", async () => {
    const { user } = await renderApp();
    const input = await screen.findByRole("textbox", { name: "Email address" });
    const release = hold("/api/trpc/invitation.listPending");
    await user.type(input, "jane@example.com{Enter}");
    await waitFor(() => expect(server.pending).toHaveLength(1));
    await user.type(input, "kim@example.com");
    expect(input).toHaveValue("jane@example.com");
    expect(screen.queryByText(/is invited/)).not.toBeInTheDocument();
    release();
    await screen.findByText(/^jane@example.com is invited/);
    expect(screen.getByText("jane@example.com")).toBeVisible();
    expect(input).toHaveValue("");
  });

  it("says why an invite was refused when the plan was downgraded meanwhile", async () => {
    const { user } = await renderApp();
    const input = await screen.findByRole("textbox", { name: "Email address" });
    server.override = (path) => {
      if (path !== "/organization/invite-member") return undefined;
      server.organizations = [{ ...acme, plan: undefined }];
      return failure(403, "ORGANIZATION_MEMBERSHIP_LIMIT_REACHED", "No places");
    };
    await user.type(input, "jane@example.com{Enter}");

    await screen.findByRole("link", { name: "Go to billing" });
    expect(await screen.findByRole("alert")).toHaveTextContent("No places");
    expect(screen.getByRole("heading", { name: "Invitations" })).toHaveFocus();
  });

  it("moves the focus off a resend that lost its place to someone else", async () => {
    const expired = {
      id: "inv_0",
      email: "jane@example.com",
      isUsable: false,
    };
    server.pending = [expired];
    const { user } = await renderApp();
    const button = await screen.findByRole("button", { name: /^Resend/ });
    server.override = (path) => {
      if (path !== "/organization/invite-member") return undefined;
      const taken = [1, 2, 3].map((n) => ({
        id: `inv_${n}`,
        email: `pending-${n}@example.com`,
        isUsable: true,
      }));
      server.pending = [expired, ...taken];
      return failure(403, "ORGANIZATION_MEMBERSHIP_LIMIT_REACHED", "No places");
    };
    await user.click(button);

    // Exactly full: the others can still be resent
    await waitFor(() => expect(button).not.toBeInTheDocument());
    expect(screen.getAllByRole("button", { name: /^Resend/ })).toHaveLength(3);
    expect(screen.getByRole("heading", { name: "Invitations" })).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent("No places");
  });

  it("does not lose the focus when the form comes back after an upgrade", async () => {
    server.organizations = [{ ...acme, plan: undefined }];
    await renderApp();
    const link = await screen.findByRole("link", { name: "Go to billing" });
    act(() => link.focus());
    server.organizations = [acme]; // Paid for in another tab
    returnToTab();
    await screen.findByRole("textbox", { name: "Email address" });
    expect(screen.getByRole("heading", { name: "Invitations" })).toHaveFocus();
  });

  it("does not show the form before it knows that there is room", async () => {
    server.organizations = [{ ...acme, plan: undefined }];
    const release = hold("/organization/list-members");
    const { queryClient } = await renderApp();
    await waitFor(() => expect(queryClient.isFetching()).toBe(1));
    await settle();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    release();
    await screen.findByRole("link", { name: "Go to billing" });
  });

  // The sidebar of another page asks for billing first, so the list can overtake it
  it("does not show the form before it knows the limit", async () => {
    server.organizations = [{ ...acme, plan: undefined }];
    const release = hold("/api/trpc/billing.subscription");
    const { queryClient, user } = await renderApp("/settings/account");
    await user.click(await screen.findByRole("link", { name: "Members" }));
    await screen.findByText("Priya Shah");
    await waitFor(() =>
      expect(
        queryClient.getQueriesData({ queryKey: pendingInvitationsQueryKey }),
      ).toEqual([[expect.anything(), expect.anything()]]),
    );
    await settle();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    release();
    await screen.findByRole("link", { name: "Go to billing" });
  });

  it.each(limitSources)(
    "shows the form when %s fails, at first or on a refresh",
    async (failing) => {
      server.organizations = [{ ...acme, plan: undefined }];
      const fail = (path: string) =>
        path === failing ? serverError(path) : undefined;
      const input = { name: "Email address" };
      server.override = fail;
      await renderApp();
      await screen.findByRole("textbox", input);

      server.override = undefined;
      returnToTab();
      await screen.findByRole("link", { name: "Go to billing" });
      expect(screen.queryByRole("textbox", input)).not.toBeInTheDocument();

      server.override = fail;
      returnToTab();
      await screen.findByRole("textbox", input);
    },
  );

  it("finishes an invite while a failed billing request is retried", async () => {
    const { user } = await renderApp();
    const input = await screen.findByRole("textbox", { name: "Email address" });
    const release = failThenHold("/api/trpc/billing.subscription");
    const loaded = requestsTo("/billing.subscription").length;
    await user.type(input, "jane@example.com{Enter}");
    await screen.findByText(/^jane@example.com is invited/);
    // The failure, and the retry that is held back
    await waitFor(() =>
      expect(requestsTo("/billing.subscription")).toHaveLength(loaded + 2),
    );
    release();
  });

  it.each(limitSources)(
    "shows the form and the list while a failed %s is retried",
    async (failing) => {
      server.pending = [
        { id: "inv_1", email: "jane@example.com", isUsable: true },
      ];
      const release = failThenHold(failing);
      await renderApp();
      await screen.findByRole("textbox", { name: "Email address" });
      expect(screen.getByRole("button", { name: /^Cancel/ })).toBeVisible();
      release();
    },
  );

  it("offers no resend while over the limit", async () => {
    server.organizations = [{ ...acme, plan: undefined }];
    server.members[acme.id].push({
      id: "mem_acme_3",
      userId: "usr_kim",
      name: "Kim Lee",
      email: "kim@example.com",
      role: "member",
    });
    server.pending = [
      { id: "inv_1", email: "jane@example.com", isUsable: false },
      { id: "inv_2", email: "mia@example.com", isUsable: true },
    ];
    await renderApp();
    // Not a count that the two rows below would contradict
    expect(
      await screen.findByText(
        /and you have 3, plus 1 pending invitation with a working link\./,
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "3 members, but the plan includes 2. Everyone keeps access.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /^Resend/ }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Cancel/ })).toHaveLength(2);
  });

  it("offers no resend while invitations outnumber the free places", async () => {
    server.pending = [1, 2, 3, 4, 5].map((n) => ({
      id: `inv_${n}`,
      email: `pending-${n}@example.com`,
      isUsable: n < 5,
    }));
    await renderApp();
    await screen.findByText(
      /^The plan includes 5 members, and you have 2, plus 4/,
    );
    expect(
      screen.getByText(
        "The link no longer works. You can renew it once there’s a free place on your plan.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /^Resend/ }),
    ).not.toBeInTheDocument();
  });

  it("shows no limit while billing is off, and does not wait for the roster", async () => {
    server.isBillingEnabled = false;
    server.organizations = [{ ...acme, plan: undefined }];
    const release = hold("/organization/list-members");
    const { queryClient } = await renderApp();
    await screen.findByRole("textbox", { name: "Email address" });
    release();
    expect(await screen.findByText("2 members")).toBeVisible();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(
      screen.getByRole("textbox", { name: "Email address" }),
    ).toHaveAccessibleDescription("Invite people to Acme Inc as members.");
  });

  it("shows a plain member the usage, and offers nothing", async () => {
    const { queryClient } = await renderApp("/northwind/settings/members");
    await screen.findByText("Dana Ortiz");
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.getByText("2 of 50 members")).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Invitations" }),
    ).not.toBeInTheDocument();
  });

  it("hides the invitations once access is lost", async () => {
    server.pending = [
      { id: "inv_1", email: "jane@example.com", isUsable: true },
    ];
    await renderApp();
    await screen.findByText("jane@example.com");
    server.organizations = [northwind];
    const gate = Promise.withResolvers<undefined>();
    server.override = (path) =>
      // Or the whole page would go with it
      path === "/organization/list" ||
      // The refusal of the member list is enough
      path === "/api/trpc/invitation.listPending"
        ? gate.promise
        : undefined;
    returnToTab();
    await screen.findByText(/^You don’t have access to this organization/);
    expect(screen.queryByText("jane@example.com")).not.toBeInTheDocument();
    gate.resolve(undefined);
  });

  it("hides the invitations once another tab changed the account", async () => {
    server.pending = [
      { id: "inv_1", email: "jane@example.com", isUsable: true },
    ];
    await renderApp();
    await screen.findByText("jane@example.com");
    // The page cannot learn about it from the session, only from the refusal.
    server.user = sam;
    server.override = (path) =>
      path === "/get-session" ? failure(500) : undefined;
    returnToTab();
    await waitFor(() =>
      expect(screen.queryByText("jane@example.com")).not.toBeInTheDocument(),
    );
  });

  it("marks the field for a refused address, and clears it once resent", async () => {
    server.pending = [
      { id: "inv_1", email: "jane@example.com", isUsable: true },
    ];
    const { user } = await renderApp();
    const input = await screen.findByRole("textbox", { name: "Email address" });
    await user.type(input, "jane@example.com{Enter}");
    await screen.findByRole("alert");
    expect(input).toBeInvalid();
    expect(input).toHaveAccessibleDescription();

    await user.type(input, "x");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "false");
    await user.type(input, "{Backspace}{Enter}");
    await screen.findByRole("alert");

    await user.click(screen.getByRole("button", { name: /^Resend/ }));
    await screen.findByText(/renewed/);
    expect(input).toHaveValue("");
    expect(input).toHaveAttribute("aria-invalid", "false");
  });

  it("leaves the focus alone if it moved on while canceling", async () => {
    server.pending = [
      { id: "inv_1", email: "jane@example.com", isUsable: true },
    ];
    const { user } = await renderApp();
    const button = await screen.findByRole("button", { name: /^Cancel/ });
    const release = hold("/organization/cancel-invitation");
    await user.click(button);
    const input = screen.getByRole("textbox", { name: "Email address" });
    await user.click(input);
    release();
    await screen.findByText("Invitation to jane@example.com canceled.");
    expect(input).toHaveFocus();
  });

  it("does not blame the field for a failed resend", async () => {
    server.pending = [
      { id: "inv_1", email: "jane@example.com", isUsable: true },
    ];
    const { user } = await renderApp();
    const button = await screen.findByRole("button", { name: /^Resend/ });
    const response = Promise.withResolvers<Response>();
    server.override = (path) =>
      path === "/organization/invite-member" ? response.promise : undefined;
    await user.click(button);
    expect(button).toHaveAccessibleName(/\(resending\)$/);
    response.resolve(failure(400));
    const alert = await screen.findByRole("alert");
    expect(
      screen.getByRole("heading", { name: "Pending invitations" })
        .parentElement,
    ).toContainElement(alert);
    const input = screen.getByRole("textbox", { name: "Email address" });
    expect(input).toHaveAttribute("aria-invalid", "false");
    expect(input).not.toHaveAccessibleDescription(/Server error/);
  });

  it("does not leave a canceled invitation when the list cannot be refreshed", async () => {
    server.pending = [
      { id: "inv_1", email: "jane@example.com", isUsable: true },
    ];
    const { user } = await renderApp();
    const button = await screen.findByRole("button", { name: /^Cancel/ });
    server.override = (path) =>
      path.startsWith("/api/trpc/invitation.listPending")
        ? failure(500)
        : undefined;
    await user.click(button);
    await waitFor(() => expect(button).not.toBeInTheDocument());
  });

  it("moves the focus after canceling without waiting for the list", async () => {
    server.pending = [
      { id: "inv_1", email: "jane@example.com", isUsable: true },
    ];
    const { user } = await renderApp();
    const cancel = await screen.findByRole("button", { name: /^Cancel/ });
    server.override = (path) =>
      path.startsWith("/api/trpc/invitation.listPending")
        ? new Promise(() => {})
        : undefined;
    await user.click(cancel);
    await waitFor(() => expect(cancel).not.toBeInTheDocument());
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Invitations" }),
      ).toHaveFocus(),
    );
  });

  it("does not let a refetch bring back a canceled invitation", async () => {
    server.pending = [
      { id: "inv_1", email: "jane@example.com", isUsable: true },
      { id: "inv_2", email: "mia@example.com", isUsable: true },
    ];
    const { user, router, queryClient } = await renderApp();
    const cancel = await screen.findByRole("button", { name: /^Cancel.*jane/ });
    const list = Promise.withResolvers<undefined>();
    const canceling = Promise.withResolvers<undefined>();
    const outdated = server.pending;
    server.override = async (path) => {
      if (path === "/organization/cancel-invitation") {
        await canceling.promise;
        return undefined;
      }
      if (!path.startsWith("/api/trpc/invitation.listPending"))
        return undefined;
      await list.promise;
      const invitations = outdated.map((invitation) => ({
        ...invitation,
        expiresAt: "2030-01-05T12:00:00.000Z",
      }));
      return Response.json([
        { result: { data: { canManage: true, invitations } } },
      ]);
    };
    returnToTab(); // Refetches the list
    await user.click(cancel);
    await user.click(screen.getByRole("link", { name: "Account" }));
    await waitFor(() => expect(cancel).not.toBeInTheDocument());
    canceling.resolve(undefined);
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    list.resolve(undefined);
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));

    server.override = (path) =>
      path.startsWith("/api/trpc/") ? new Promise(() => {}) : undefined;
    act(() => router.history.back());
    await screen.findByText("mia@example.com");
    expect(screen.queryByText("jane@example.com")).toBeNull();
  });

  it("does not show a canceled invitation on the way back", async () => {
    server.pending = [
      { id: "inv_1", email: "jane@example.com", isUsable: true },
      { id: "inv_2", email: "mia@example.com", isUsable: true },
    ];
    const { user, router, queryClient } = await renderApp();
    const cancel = await screen.findByRole("button", { name: /^Cancel.*jane/ });
    const release = hold("/organization/cancel-invitation");
    await user.click(cancel);
    await user.click(screen.getByRole("link", { name: "Account" }));
    await waitFor(() => expect(cancel).not.toBeInTheDocument());
    release();
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(server.pending).toHaveLength(1);

    const list = "/api/trpc/invitation.listPending";
    server.override = (path) =>
      path.startsWith(list) ? new Promise(() => {}) : undefined;
    act(() => router.history.back());
    await screen.findByText("mia@example.com");
    expect(screen.queryByText("jane@example.com")).toBeNull();
  });

  it("tells a guest that they cannot invite", async () => {
    server.user = { ...alex, isAnonymous: true };
    await renderApp();
    await screen.findByText("Guests cannot invite people.");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Log in again" }),
    ).not.toBeInTheDocument();
  });

  it("tells an unverified owner how to verify, and keeps canceling possible", async () => {
    server.user = { ...alex, emailVerified: false };
    server.pending = [
      { id: "inv_1", email: "jane@example.com", isUsable: true },
    ];
    await renderApp();
    await screen.findByText(/^Verify your email address to invite people/);
    expect(screen.getByRole("button", { name: "Log in again" })).toBeVisible();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Resend/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Cancel/ })).toBeVisible();
  });
});

describe("the invitation page", () => {
  const link = "/invite/harbor";
  const findAccept = () =>
    screen.findByRole("button", { name: "Accept invitation" });

  it("joins only on request, then shows the new organization everywhere", async () => {
    const { user, router } = await renderApp(link);
    await screen.findByRole("heading", { name: "Join Harbor Co" });
    expect(server.organizations).not.toContain(harbor);

    await user.click(await findAccept());
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/harbor/settings/members"),
    );
    expect(requestsTo("/accept-invitation")).toEqual([
      { invitationId: "inv_harbor" },
    ]);
    await findSwitcher("Harbor Co");
    expect(await screen.findByText("Mia Wolf")).toBeVisible();

    await user.click(await screen.findByRole("link", { name: "Billing" }));
    await screen.findByText("Only owners and admins can manage billing.");
  });

  it("does not call the invitation invalid while joining", async () => {
    const { user } = await renderApp(link);
    const accept = await findAccept();
    const release = hold("/organization/list");
    await user.click(accept);
    await waitFor(() => expect(server.organizations).toContain(harbor));
    returnToTab();
    await settle();
    expect(screen.queryByText(/no longer valid/)).not.toBeInTheDocument();
    // Leaving would not stop the acceptance
    expect(screen.getByRole("link", { name: "Not now" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    release();
    await findSwitcher("Harbor Co");
    expect(requestsTo("/get-invitation")).toHaveLength(1);
  });

  it("opens the organization by its current slug", async () => {
    const { user, router } = await renderApp(link);
    const accept = await findAccept();
    server.override = (path) => {
      if (path !== "/organization/accept-invitation") return undefined;
      server.organizations = [
        ...server.organizations,
        { ...harbor, slug: "harbor-2" },
      ];
      return Response.json({ invitation: { id: "inv_harbor" } });
    };
    await user.click(accept);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/harbor-2/settings/members"),
    );
  });

  it("names the new organization even if the list cannot be refreshed", async () => {
    const { user } = await renderApp(link);
    const accept = await findAccept();
    server.override = (path) =>
      path === "/organization/list" ? failure(403) : undefined;
    await user.click(accept);
    await findSwitcher("Harbor Co");
  });

  it("hides the invitation once another tab changed the account", async () => {
    await renderApp(link);
    const accept = await findAccept();
    server.user = sam;
    server.override = (path) =>
      path === "/get-session" ? failure(500) : undefined;
    returnToTab();
    await screen.findByText(/^Another account is now signed in/);
    expect(accept).not.toBeInTheDocument();
  });

  it("does not pull back a user who moved on while joining", async () => {
    const { user, router } = await renderApp(link);
    const accept = await findAccept();
    const release = hold("/organization/accept-invitation");
    await user.click(accept);
    // The page has no links of its own
    await act(() =>
      router.navigate({
        to: "/$organizationSlug/settings/billing",
        params: { organizationSlug: "acme" },
      }),
    );
    release();
    await user.click(await findSwitcher("Acme Inc"));
    await screen.findByRole("menuitemradio", { name: "Harbor Co" });
    expect(router.state.location.pathname).toBe("/acme/settings/billing");

    // Nor offers the used invitation again, even before the server answers
    hold("/organization/get-invitation");
    act(() => router.history.back());
    await screen.findByText("Loading invitation...");
    expect(screen.queryByRole("button", { name: /^Accept/ })).toBeNull();
  });

  it("does not pull back a user whose next page is still loading", async () => {
    const { user, router } = await renderApp(link);
    const accept = await findAccept();
    const release = hold("/organization/accept-invitation");
    await user.click(accept);
    const finishOpening = startOpeningMembers(router, acme);
    release();
    await settle();
    finishOpening();
    await screen.findByText("Priya Shah");
    await settle();
    expect(router.state.location.pathname).toBe("/acme/settings/members");
  });

  it("does not cancel the first requests of someone who signed in while joining", async () => {
    const { user, router } = await renderApp(link);
    const accept = await findAccept();
    const accepted = Promise.withResolvers<Response>();
    const list = Promise.withResolvers<undefined>();
    server.override = (path) =>
      path === "/organization/accept-invitation"
        ? accepted.promise
        : path === "/organization/list"
          ? list.promise
          : undefined;
    await user.click(accept);
    server.user = sam;
    returnToTab();
    await screen.findByText(sam.email);
    act(
      () =>
        void router.navigate({
          to: "/$organizationSlug/settings/billing",
          params: { organizationSlug: "acme" },
        }),
    );
    await settle();

    accepted.resolve(Response.json({ invitation: { id: "inv_harbor" } }));
    await settle();
    list.resolve(undefined);
    await findSwitcher("Acme Inc");
    expect(router.state.location.pathname).toBe("/acme/settings/billing");
  });

  it("does not redirect someone who signed in while joining", async () => {
    const { user, router, queryClient } = await renderApp(link);
    const accept = await findAccept();
    // Accepted before the other sign-in, answered after it
    const accepted = Promise.withResolvers<Response>();
    server.override = (path) =>
      path === "/organization/accept-invitation" ? accepted.promise : undefined;
    await user.click(accept);
    server.user = sam;
    returnToTab();
    await screen.findByText(sam.email);
    accepted.resolve(Response.json({ invitation: { id: "inv_harbor" } }));
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(router.state.location.pathname).toBe(link);
    // Nor is it offered again when they switch back
    const { queryKey } = invitationQueryOptions("inv_harbor", alex.id);
    expect(queryClient.getQueryData(queryKey)).toBeUndefined();
  });

  it("recovers when the answer to an acceptance is lost", async () => {
    const { user } = await renderApp(link);
    const accept = await findAccept();
    server.override = (path) => {
      if (path !== "/organization/accept-invitation") return undefined;
      server.organizations = [...server.organizations, harbor];
      server.members[harbor.id] = rosterOf(harbor);
      server.invitedEmail = null;
      return failure(500);
    };
    await user.click(accept);
    await findSwitcher("Harbor Co");
    expect(await screen.findByText("Mia Wolf")).toBeVisible();
  });

  it("declines", async () => {
    const { user } = await renderApp(link);
    await user.click(await screen.findByRole("button", { name: "Decline" }));
    expect(
      await screen.findByRole("heading", { name: "Invitation declined" }),
    ).toHaveFocus();
    expect(screen.getByText("You declined to join Harbor Co.")).toBeVisible();
    expect(requestsTo("/reject-invitation")).toEqual([
      { invitationId: "inv_harbor" },
    ]);
    expect(server.organizations).not.toContain(harbor);
  });

  it("does not offer an invitation again that was declined after leaving the page", async () => {
    const { user, router, queryClient } = await renderApp(link);
    const decline = await screen.findByRole("button", { name: "Decline" });
    const release = hold("/organization/reject-invitation");
    await user.click(decline);
    await act(() =>
      router.navigate({
        to: "/$organizationSlug/settings/billing",
        params: { organizationSlug: "acme" },
      }),
    );
    release();
    await waitFor(() => expect(server.invitedEmail).toBeNull());
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));

    hold("/organization/get-invitation");
    act(() => router.history.back());
    await screen.findByText("Loading invitation...");
  });

  it("notices a decline that completes after coming back to the page", async () => {
    const { user, router } = await renderApp(link);
    const decline = await screen.findByRole("button", { name: "Decline" });
    const release = hold("/organization/reject-invitation");
    await user.click(decline);
    await act(() =>
      router.navigate({
        to: "/$organizationSlug/settings/billing",
        params: { organizationSlug: "acme" },
      }),
    );
    act(() => router.history.back());
    // Neither answer can be given again meanwhile
    await user.click(await findAccept());
    await user.click(screen.getByRole("button", { name: "Declining..." }));
    expect(requestsTo("/accept-invitation")).toEqual([]);
    expect(requestsTo("/reject-invitation")).toHaveLength(1);
    release();
    expect(
      await screen.findByRole("heading", {
        name: "This invitation is no longer valid",
      }),
    ).toHaveFocus();
  });

  it.each([
    { name: "Accept invitation", pending: "Joining...", path: "accept" },
    { name: "Decline", pending: "Declining...", path: "reject" },
  ])("keeps the focus on “$name” when it fails", async (action) => {
    const { user } = await renderApp(link);
    const button = await screen.findByRole("button", { name: action.name });
    const response = Promise.withResolvers<Response>();
    server.override = (path) =>
      path === `/organization/${action.path}-invitation`
        ? response.promise
        : undefined;
    await user.click(button);
    expect(button).toHaveTextContent(action.pending);
    // Neither answer can be given while one is under way
    await user.click(
      screen.getByRole("button", { name: /^(Accept|Decline$)/ }),
    );
    await user.click(button);
    response.resolve(failure(500));
    await screen.findByRole("alert");
    expect(button).toHaveFocus();
    expect([
      ...requestsTo("/accept-invitation"),
      ...requestsTo("/reject-invitation"),
    ]).toHaveLength(1);
  });

  it("keeps the focus when signing out fails", async () => {
    server.user = sam;
    const { user } = await renderApp(link);
    const button = await screen.findByRole("button", {
      name: "Use another account",
    });
    const response = Promise.withResolvers<Response>();
    server.override = (path) =>
      path === "/sign-out" ? response.promise : undefined;
    await user.click(button);
    expect(button).toHaveTextContent("Signing out...");
    response.resolve(failure(500));
    await screen.findByText(/^Could not sign out/);
    expect(button).toHaveFocus();
  });

  it("keeps the notice and the focus while trying again", async () => {
    server.override = (path) =>
      path === "/organization/get-invitation" ? failure(403) : undefined;
    const { user } = await renderApp(link);
    const retry = await screen.findByRole("button", { name: "Try again" });
    const release = hold("/organization/get-invitation");
    const before = requestsTo("/get-invitation").length;
    await user.click(retry);
    await user.click(retry);
    expect(retry).toHaveTextContent("Loading...");
    expect(retry).toHaveFocus();
    expect(requestsTo("/get-invitation")).toHaveLength(before + 1);
    release();
    await findAccept();
  });

  it.each(["/", "?utm_source=mail", "#top"])(
    "opens Members after joining from a link that ends in %s",
    async (end) => {
      const { user, router } = await renderApp(`${link}${end}`);
      await user.click(await findAccept());
      await waitFor(() =>
        expect(router.state.location.pathname).toBe("/harbor/settings/members"),
      );
    },
  );

  it("opens Members also when the URL has lost its query string since", async () => {
    const { user, router } = await renderApp(`${link}?utm_source=mail`);
    const accept = await findAccept();
    const release = hold("/organization/accept-invitation");
    await user.click(accept);
    // As after going back to onboarding and opening the invitation there
    await act(() => router.navigate({ href: link }));
    release();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/harbor/settings/members"),
    );
  });

  it("leads to Members after signing in again, also then", async () => {
    const { user, router } = await renderApp(`${link}?utm_source=mail`);
    const accept = await findAccept();
    const gate = Promise.withResolvers<undefined>();
    server.override = (path) =>
      path === "/organization/accept-invitation"
        ? gate.promise
        : path === "/get-session"
          ? Response.json(null)
          : undefined;
    await user.click(accept);
    await act(() => router.navigate({ href: link }));
    returnToTab();
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    gate.resolve(undefined);
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        returnTo: "/harbor/settings/members",
      }),
    );
  });

  it("says so when the invitation is not valid", async () => {
    server.invitedEmail = null;
    await renderApp(link);
    await screen.findByRole("heading", {
      name: "This invitation is no longer valid",
    });
    // The API gets the full ID
    expect(requestsTo("/get-invitation?id=inv_harbor")).toHaveLength(1);
  });

  it("says so when the invitation is canceled meanwhile", async () => {
    const { user } = await renderApp(link);
    const accept = await findAccept();
    server.invitedEmail = null;
    await user.click(accept);
    await screen.findByRole("heading", {
      name: "This invitation is no longer valid",
    });
  });

  it.each([
    {
      reason: "another account",
      user: sam,
      title: "This invitation is for another account",
      button: "Use another account",
    },
    {
      reason: "an unverified address",
      user: { ...alex, emailVerified: false },
      title: "Verify your email address",
      button: "Log in again",
    },
  ])("offers $reason a way back", async ({ user: account, title, button }) => {
    server.user = account;
    const { user, router } = await renderApp(link);
    await screen.findByRole("heading", { name: title });
    const setHref = vi
      .spyOn(window.location, "href", "set")
      .mockImplementation(() => {});
    onTestFinished(() => setHref.mockRestore());

    await user.click(screen.getByRole("button", { name: button }));
    await waitFor(() =>
      expect(setHref).toHaveBeenCalledWith(
        `/login?returnTo=${encodeURIComponent(link)}`,
      ),
    );
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ returnTo: link }),
    );
  });

  it.each(["Log in", "Sign up"])(
    "leads a signed-out visitor through “%s” and back, without joining",
    async (mode) => {
      server.user = null;
      const { user, router } = await renderApp(link);
      expect(router.state.location.pathname).toBe("/login");
      if (mode === "Sign up") {
        await user.click(screen.getByRole("link", { name: mode }));
        await screen.findByRole("heading", { name: "Create your account" });
      }
      await user.click(
        screen.getByRole("button", { name: "Continue with email" }),
      );
      await user.type(screen.getByRole("textbox"), `${alex.email}{Enter}`);
      await user.type(
        await screen.findByRole("textbox", { name: "Verification code" }),
        "123456{Enter}",
      );

      await findAccept();
      expect(router.state.location.pathname).toBe(link);
      expect(server.organizations).not.toContain(harbor);
    },
  );

  it("keeps an invitation to a full organization, and accepts it later", async () => {
    const message = "This organization has no room for new members right now.";
    server.override = (path) =>
      path === "/organization/accept-invitation"
        ? failure(403, "ORGANIZATION_MEMBERSHIP_LIMIT_REACHED", message)
        : undefined;
    const { user } = await renderApp(link);
    await user.click(await findAccept());
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    // Declining is not the only way out
    expect(screen.getByRole("link", { name: "Not now" })).toHaveAttribute(
      "href",
      "/",
    );

    server.override = undefined;
    await user.click(await findAccept());
    await findSwitcher("Harbor Co");
  });

  it("does not offer a declined invitation again when its link is reopened", async () => {
    const { user, router } = await renderApp(link);
    await user.click(await screen.findByRole("button", { name: "Decline" }));
    await user.click(await screen.findByRole("link", { name: "Continue" }));
    await screen.findByRole("heading", { name: /^Welcome/ });
    const release = hold("/organization/get-invitation");
    act(() => router.history.push(link));
    await screen.findByText("Loading invitation...");
    release();
    await screen.findByRole("heading", {
      name: "This invitation is no longer valid",
    });
  });

  it("treats an invitation for another role as not valid", async () => {
    server.invitedRole = "admin";
    await renderApp(link);
    await screen.findByRole("heading", {
      name: "This invitation is no longer valid",
    });
  });

  it("does not take the organizations from a list requested before joining", async () => {
    const before = Response.json(server.organizations);
    const gate = Promise.withResolvers<Response>();
    let requests = 0;
    server.override = (path) =>
      path === "/organization/list" && requests++ === 0
        ? gate.promise
        : undefined;
    const { user } = await renderApp(link);
    await user.click(await findAccept());
    await waitFor(() => expect(server.organizations).toHaveLength(3));
    await findSwitcher("Harbor Co");
    gate.resolve(before);
    await settle();
    await findSwitcher("Harbor Co");
  });
});
