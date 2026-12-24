/** @file Inviting people on the Members page, and answering an invitation link. */

import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import {
  alex,
  failure,
  fetchMock,
  findTrigger,
  harbor,
  hold,
  northwind,
  renderApp,
  returnToTab,
  sam,
  server,
  settle,
} from "./test-app";

const requestsTo = (path: string) =>
  fetchMock.mock.calls
    .filter(([input]) => String(input).includes(path))
    .map(([, init]) => JSON.parse(String(init?.body ?? "null")));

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
        organizationId: server.activeId,
      },
    ]);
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
  });

  it("offers a plain member nothing", async () => {
    server.activeId = northwind.id;
    const { queryClient } = await renderApp();
    await screen.findByText("Dana Ortiz");
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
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
    returnToTab();
    await screen.findByText(/^You don’t have access to this organization/);
    await waitFor(() =>
      expect(screen.queryByText("jane@example.com")).not.toBeInTheDocument(),
    );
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
    expect(button).toHaveTextContent("Resending...");
    response.resolve(failure(400));
    const alert = await screen.findByRole("alert");
    expect(
      screen.getByRole("heading", { name: "Pending invitations" })
        .parentElement,
    ).toContainElement(alert);
    const input = screen.getByRole("textbox", { name: "Email address" });
    expect(input).toHaveAttribute("aria-invalid", "false");
    expect(input).not.toHaveAccessibleDescription();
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
    await user.click(screen.getByRole("link", { name: "Settings" }));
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
    await user.click(screen.getByRole("link", { name: "Settings" }));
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
    // A user of several organizations, as a new session can start in another one
    expect(
      await screen.findByText(/^Verify your email address to invite people/),
    ).toHaveTextContent(/switch back to this organization/);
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
      expect(router.state.location.pathname).toBe("/members"),
    );
    expect(requestsTo("/accept-invitation")).toEqual([
      { invitationId: "inv_harbor" },
    ]);
    await findTrigger("Harbor Co");
    expect(await screen.findByText("Mia Wolf")).toBeVisible();

    await user.click(screen.getByRole("link", { name: "Settings" }));
    await screen.findByText(
      "Only owners and admins of Harbor Co can manage billing.",
    );
  });

  // The page remounts and refetches while the session is reloaded.
  it("does not call the invitation invalid while joining", async () => {
    const { user } = await renderApp(link);
    const accept = await findAccept();
    const release = hold("/get-session");
    await user.click(accept);
    await waitFor(() => expect(server.activeId).toBe(harbor.id));
    returnToTab();
    expect(screen.queryByText(/no longer valid/)).not.toBeInTheDocument();
    release();
    await findTrigger("Harbor Co");
    expect(screen.queryByText(/no longer valid/)).not.toBeInTheDocument();
    expect(requestsTo("/get-invitation")).toHaveLength(1);
  });

  it("names the new organization even if the list cannot be refreshed", async () => {
    const { user } = await renderApp(link);
    const accept = await findAccept();
    server.override = (path) =>
      path === "/organization/list" ? failure(403) : undefined;
    await user.click(accept);
    await findTrigger("Harbor Co");
  });

  it("hides the invitation once another tab changed the account", async () => {
    await renderApp(link);
    const accept = await findAccept();
    server.user = sam;
    server.override = (path) =>
      path === "/get-session" ? failure(500) : undefined;
    returnToTab();
    await screen.findByText("Another account is now signed in");
    expect(accept).not.toBeInTheDocument();
  });

  it("does not pull back a user who moved on while joining", async () => {
    const { user, router } = await renderApp(link);
    const accept = await findAccept();
    const release = hold("/organization/accept-invitation");
    await user.click(accept);
    // The page has no links of its own
    await act(() => router.navigate({ to: "/settings" }));
    // Two switches at once would leave the winner to chance.
    expect(await findTrigger("Acme Inc")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    release();
    await findTrigger("Harbor Co");
    expect(router.state.location.pathname).toBe("/settings");

    // Nor offers the used invitation again, even before the server answers
    hold("/organization/get-invitation");
    act(() => router.history.back());
    await screen.findByText("Loading invitation...");
    expect(screen.queryByRole("button", { name: /^Accept/ })).toBeNull();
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
    act(() => void router.navigate({ to: "/settings" }));
    await settle();

    accepted.resolve(Response.json({ invitation: { id: "inv_harbor" } }));
    await settle();
    list.resolve(undefined);
    await findTrigger("Acme Inc");
    expect(router.state.location.pathname).toBe("/settings");
  });

  it("does not redirect someone who signed in while joining", async () => {
    const { user, router, queryClient } = await renderApp(link);
    const accept = await findAccept();
    const release = hold("/get-session");
    await user.click(accept);
    await waitFor(() => expect(server.activeId).toBe(harbor.id));
    server.user = sam;
    release();
    await screen.findByText(sam.email);
    await waitFor(() =>
      expect(screen.queryByText("Joining...")).not.toBeInTheDocument(),
    );
    expect(router.state.location.pathname).toBe(link);
    // Nor is it offered again when they switch back
    const cached = queryClient.getQueriesData({
      queryKey: ["invitation", "detail"],
    });
    expect(cached.filter(([, data]) => data)).toEqual([]);
  });

  it("recovers when the answer to an acceptance is lost", async () => {
    const { user } = await renderApp(link);
    const accept = await findAccept();
    server.override = (path) => {
      if (path !== "/organization/accept-invitation") return undefined;
      // Joined, but not switched
      server.organizations = [...server.organizations, harbor];
      server.invitedEmail = null;
      return failure(500);
    };
    await user.click(accept);
    await findTrigger("Harbor Co");
    expect(server.activeId).toBe(harbor.id);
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
    await act(() => router.navigate({ to: "/settings" }));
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
    await act(() => router.navigate({ to: "/settings" }));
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

  it("opens Members after joining from a link with a trailing slash", async () => {
    const { user, router } = await renderApp(`${link}/`);
    await user.click(await findAccept());
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/members"),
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

  it("does not offer a declined invitation again on the way back", async () => {
    const { user, router } = await renderApp(link);
    await user.click(await screen.findByRole("button", { name: "Decline" }));
    await user.click(await screen.findByRole("link", { name: "Continue" }));
    await screen.findByRole("heading", { name: /^Welcome/ });
    const release = hold("/organization/get-invitation");
    act(() => router.history.back());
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
    await waitFor(() => expect(server.activeId).toBe(harbor.id));
    gate.resolve(before);
    await findTrigger("Harbor Co");
  });
});
