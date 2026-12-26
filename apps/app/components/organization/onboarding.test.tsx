/** @file Who gets into the app, and how the others get an organization. */

import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  acme,
  alex,
  failure,
  fetchMock,
  findSwitcher,
  harbor,
  hold,
  northwind,
  renderApp,
  returnToTab,
  rosterOf,
  sam,
  server,
  settle,
} from "#components/test-app";

const newUser = { ...alex, name: "" };

function startWithoutActiveOrganization(options: Partial<typeof server> = {}) {
  Object.assign(server, {
    user: newUser,
    activeId: null,
    organizations: [],
    invitedEmail: null,
    ...options,
  });
}

const nameField = () => screen.findByRole("textbox", { name: "Your name" });
const organizationField = () =>
  screen.findByRole("textbox", { name: "Organization name" });
const submitButton = () => screen.getByRole("button", { name: "Continue" });

const requestsTo = (path: string) =>
  fetchMock.mock.calls.filter(([input]) => String(input).includes(path));

describe("the guard", () => {
  it.each(["/", "/settings/members", "/settings/billing"])(
    "sends a user without an organization from %s to onboarding",
    async (path) => {
      startWithoutActiveOrganization();
      const { router } = await renderApp(path);
      expect(router.state.location.pathname).toBe("/onboarding");
      expect(await nameField()).toBeVisible();
      expect(requestsTo("list-members")).toHaveLength(0);
      expect(requestsTo("billing.subscription")).toHaveLength(0);
    },
  );

  it.each([null, "org_gone"])(
    "offers the memberships when the active organization is %s",
    async (activeId) => {
      server.activeId = activeId;
      const { user, router } = await renderApp("/settings/billing?tab=billing");
      await screen.findByRole("heading", { name: "Choose an organization" });
      expect(
        screen.queryByRole("textbox", { name: "Organization name" }),
      ).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Northwind Labs" }));
      await findSwitcher("Northwind Labs");
      expect(router.state.location.href).toBe("/settings/billing?tab=billing");
    },
  );

  it("keeps users with an organization out of onboarding", async () => {
    const { router } = await renderApp(
      "/onboarding?returnTo=%2Fsettings%2Fmembers",
    );
    await findSwitcher("Acme Inc");
    expect(router.state.location.href).toBe("/settings/members");
  });

  it("does not go in circles when onboarding is its own return page", async () => {
    const { router } = await renderApp("/onboarding?returnTo=%2Fonboarding");
    await findSwitcher("Acme Inc");
    expect(router.state.location.href).toBe("/");
  });

  it.each(["/get-session", "/organization/list"])(
    "shows a retry, not onboarding, when %s fails",
    async (path) => {
      server.override = (requested) =>
        requested === path ? failure(503) : undefined;
      const { user, router } = await renderApp("/settings/members");
      await screen.findByRole("heading", { name: "Something went wrong" });
      expect(router.state.location.pathname).toBe("/settings/members");

      server.override = undefined;
      await user.click(screen.getByRole("button", { name: "Try Again" }));
      await findSwitcher("Acme Inc");
      expect(await screen.findByText("Priya Shah")).toBeVisible();
    },
  );

  it("takes the pages down when the user loses the active organization", async () => {
    const { router } = await renderApp("/settings/members");
    await screen.findByText("Priya Shah");
    server.organizations = [northwind];
    returnToTab();
    await screen.findByRole("heading", { name: "Choose an organization" });
    expect(screen.queryByText("Priya Shah")).not.toBeInTheDocument();
    expect(router.state.location.search).toEqual({
      returnTo: "/settings/members",
    });
  });

  it("asks once, not in a loop, when the membership is gone", async () => {
    await renderApp("/settings/members");
    await screen.findByText("Priya Shah");
    const before = requestsTo("/get-session").length;
    server.organizations = [];
    // Slow enough for an answer to interrupt the guard that asked for it
    server.override = () =>
      new Promise((resolve) => setTimeout(resolve, 20, undefined));
    returnToTab();
    await nameField();
    await settle();
    expect(requestsTo("/get-session").length - before).toBeLessThan(6);
  });

  it("follows another tab to an organization the list does not have yet", async () => {
    const { router } = await renderApp("/settings/members");
    await screen.findByText("Priya Shah");
    server.organizations = [northwind, acme, harbor];
    server.members[harbor.id] = rosterOf(harbor);
    server.activeId = harbor.id;
    returnToTab();
    await findSwitcher("Harbor Co");
    expect(await screen.findByText("Mia Wolf")).toBeVisible();
    expect(router.state.location.pathname).toBe("/settings/members");
  });

  it("sends an expired session to login with the page to return to", async () => {
    server.user = null;
    const { router } = await renderApp(
      "/onboarding?returnTo=%2Fsettings%2Fbilling",
    );
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.search).toEqual({
      returnTo: "/onboarding?returnTo=%2Fsettings%2Fbilling",
    });
  });
});

describe("a new user", () => {
  it("confirms the names and opens the dashboard", async () => {
    startWithoutActiveOrganization();
    const { user, router } = await renderApp("/");
    await user.type(await nameField(), "Alex Kim");
    expect(await organizationField()).toHaveValue("Alex Kim’s organization");
    await user.clear(await organizationField());
    await user.type(await organizationField(), "Harbor{Enter}");

    await findSwitcher("Harbor");
    expect(router.state.location.href).toBe("/");
    expect(
      await screen.findByRole("heading", { name: "Welcome, Alex Kim" }),
    ).toBeVisible();
    expect(server.organizations).toMatchObject([
      { name: "Harbor", role: "owner" },
    ]);
  });

  it("is not offered an organization name that the API refuses as too long", async () => {
    startWithoutActiveOrganization();
    const { user } = await renderApp("/");
    await user.click(await nameField());
    await user.paste("x".repeat(85));
    expect(await organizationField()).toHaveValue(
      `${"x".repeat(85)}’s organization`,
    );
    await user.paste("x");
    expect(await organizationField()).toHaveValue("");
  });

  it.each(["click", "Tab"])(
    "replaces the suggested organization name by typing after a %s, not a typed one",
    async (how) => {
      startWithoutActiveOrganization({ user: alex });
      const { user } = await renderApp("/");
      const field = await organizationField();
      const enter = async () => {
        await user.click(await nameField());
        await (how === "Tab" ? user.tab() : user.click(field));
      };
      await enter();
      await user.keyboard("Harbor");
      expect(field).toHaveValue("Harbor");

      await user.click(await nameField());
      await user.click(field);
      await user.keyboard(" Co");
      expect(field).toHaveValue("Harbor Co");
    },
  );

  // The end of a click clears the selection in Safari, unless it is canceled. The
  // simulated click above does not, so this checks the canceling itself.
  it("keeps the selection of the first click, and lets the next place the caret", async () => {
    startWithoutActiveOrganization({ user: alex });
    await renderApp("/");
    const field = await organizationField();
    const click = () => {
      fireEvent.mouseDown(field);
      field.focus();
      return fireEvent.mouseUp(field); // False if canceled
    };
    expect(click()).toBe(false);
    expect(click()).toBe(true);
  });

  it("only has to confirm what is known, and returns to the page asked for", async () => {
    startWithoutActiveOrganization({ user: alex });
    const { user, router } = await renderApp("/settings/billing?tab=billing");
    expect(await nameField()).toHaveValue("Alex Kim");
    await user.click(submitButton());
    await findSwitcher("Alex Kim’s organization");
    expect(router.state.location.href).toBe("/settings/billing?tab=billing");
  });

  it.each(["activation", "response"] as const)(
    "gets one organization when the first attempt fails at the %s",
    async (createFailsAt) => {
      startWithoutActiveOrganization({ createFailsAt });
      // Neither the creation nor looking for its result gets through
      const { user } = await renderApp("/");
      await user.type(await nameField(), "Alex");
      server.override = (path) =>
        path === "/organization/list" ? failure(503) : undefined;
      await user.click(submitButton());
      await screen.findByRole("alert");
      expect(server.organizations).toHaveLength(1);

      Object.assign(server, { override: undefined, createFailsAt: undefined });
      if (createFailsAt === "activation") {
        // Also when the name was changed in between
        await user.type(await organizationField(), " 2");
        await user.click(submitButton());
      } else {
        returnToTab(); // It is active, which a refetch finds out
      }
      await findSwitcher("Alex’s organization");
      expect(server.organizations).toHaveLength(1);
    },
  );

  it("is offered the organization of a failed attempt after a reload", async () => {
    startWithoutActiveOrganization({
      user: alex,
      organizations: [{ ...acme, colleague: undefined }],
    });
    const { user } = await renderApp("/");
    await user.click(await screen.findByRole("button", { name: "Acme Inc" }));
    await findSwitcher("Acme Inc");
    expect(server.organizations).toHaveLength(1);
  });

  it("keeps the name, and what was typed, when the creation fails", async () => {
    startWithoutActiveOrganization();
    const { user } = await renderApp("/");
    await user.type(await nameField(), "Alex Kim");
    server.override = (path) =>
      path === "/organization/create" ? failure(500) : undefined;
    await user.click(submitButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Server error");
    expect(server.user?.name).toBe("Alex Kim");
    expect(await nameField()).toHaveValue("Alex Kim");

    server.override = undefined;
    await user.click(submitButton());
    await findSwitcher("Alex Kim’s organization");
  });

  it("does not show the next user the failed sign-out of the previous one", async () => {
    startWithoutActiveOrganization({ user: alex });
    const { user } = await renderApp("/");
    await nameField();
    server.override = (path) =>
      path === "/sign-out" ? failure(500) : undefined;
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    await screen.findByText(/^Could not sign out/);

    // Another tab signs in as someone else
    server.user = sam;
    returnToTab();
    await screen.findByText("sam@example.com");
    expect(screen.queryByText(/^Could not sign out/)).toBeNull();
  });

  it("does not create an organization when saving the name fails", async () => {
    startWithoutActiveOrganization();
    const { user } = await renderApp("/");
    await user.type(await nameField(), "Alex Kim");
    server.override = (path) =>
      path === "/update-user" ? failure(500) : undefined;
    await user.click(submitButton());
    await screen.findByRole("alert");
    expect(server.organizations).toEqual([]);
  });

  it("does not take a taken slug for someone else's while the lookup fails", async () => {
    startWithoutActiveOrganization({ user: alex, createFailsAt: "activation" });
    const { user } = await renderApp("/");
    await nameField();
    server.override = (path) =>
      path === "/organization/list" ? failure(503) : undefined;
    // Creates it, but cannot activate it. Then finds the slug taken.
    for (const attempt of [1, 2, 3]) {
      await user.click(submitButton());
      await waitFor(() =>
        expect(requestsTo("/organization/create")).toHaveLength(attempt),
      );
      await screen.findByText("Server error");
      await screen.findByRole("button", { name: "Continue" });
    }

    Object.assign(server, { override: undefined, createFailsAt: undefined });
    await user.click(submitButton());
    await findSwitcher("Alex Kim’s organization");
    expect(server.organizations).toHaveLength(1);
  });

  it("saves the name of the last attempt, even if it is the original one", async () => {
    startWithoutActiveOrganization({ user: alex });
    const { user } = await renderApp("/");
    await user.type(await nameField(), " Jr");
    // The name is saved, but the session does not show it
    server.override = (path) => {
      if (path === "/organization/create") return failure(500);
      if (path === "/get-session") return failure(503);
      return undefined;
    };
    await user.click(submitButton());
    await screen.findByText("Server error");
    expect(server.user?.name).toBe("Alex Kim Jr");

    server.override = undefined;
    await user.type(await nameField(), "{Backspace}{Backspace}{Backspace}");
    await user.click(submitButton());
    await findSwitcher("Alex Kim’s organization");
    expect(server.user?.name).toBe("Alex Kim");
  });

  it("is not stuck with an organization that got no owner", async () => {
    startWithoutActiveOrganization({ user: alex, createFailsAt: "membership" });
    const { user } = await renderApp("/");
    await nameField();
    await user.click(submitButton());
    await screen.findByRole("alert");
    server.createFailsAt = undefined;
    await user.click(submitButton()); // The slug is taken
    await screen.findByText("Already exists");
    await user.click(submitButton());
    await findSwitcher("Alex Kim’s organization");
  });

  it("does not accept blank names", async () => {
    startWithoutActiveOrganization();
    const { user } = await renderApp("/");
    await user.type(await nameField(), "   ");
    expect(await nameField()).toBeInvalid();
    await user.click(submitButton());
    expect(requestsTo("/update-user")).toHaveLength(0);
  });

  it("does not submit twice", async () => {
    startWithoutActiveOrganization({ user: alex });
    const { user } = await renderApp("/");
    await nameField();
    const release = hold("/organization/create");
    await user.click(submitButton());
    await user.click(
      await screen.findByRole("button", { name: "Creating..." }),
    );
    release();
    await findSwitcher("Alex Kim’s organization");
    expect(server.organizations).toHaveLength(1);
  });
});

describe("onboarding, when a request fails or another tab interferes", () => {
  it("sees a retry when the session cannot be read after the creation", async () => {
    startWithoutActiveOrganization({ user: alex });
    const { user } = await renderApp("/");
    await nameField();
    server.override = (path) =>
      path === "/get-session" && server.activeId ? failure(503) : undefined;
    await user.click(submitButton());
    await screen.findByRole("heading", { name: "Something went wrong" });
    // The mounted page reports the failure a moment before the guard does, which
    // replaces the button.
    await settle();
    server.override = undefined;
    await user.click(screen.getByRole("button", { name: "Try Again" }));
    await findSwitcher("Alex Kim’s organization");
    expect(server.organizations).toHaveLength(1);
  });

  it("can retry when only the guard of onboarding fails", async () => {
    startWithoutActiveOrganization();
    const { user, router } = await renderApp("/invite/harbor");
    await screen.findByRole("heading", { name: /no longer valid/ });
    server.override = (path) =>
      path === "/organization/list" ? failure(503) : undefined;
    await act(() => router.navigate({ to: "/onboarding" }));
    await screen.findByRole("heading", { name: "Something went wrong" });
    await settle();
    server.override = undefined;
    await user.click(screen.getByRole("button", { name: "Try Again" }));
    expect(await nameField()).toBeVisible();
  });

  it("can retry when the organizations of the next user do not load", async () => {
    startWithoutActiveOrganization({ user: alex });
    const { user } = await renderApp("/");
    await nameField();
    server.user = { ...sam, name: "" };
    server.override = (path) =>
      path === "/organization/list" ? failure(503) : undefined;
    returnToTab();
    await screen.findByRole("heading", { name: "Something went wrong" });
    await settle();
    server.override = undefined;
    await user.click(screen.getByRole("button", { name: "Try Again" }));
    expect(await nameField()).toHaveValue("");
    expect(screen.getByText(sam.email)).toBeVisible();
  });

  it("can retry when refreshing the organizations fails", async () => {
    startWithoutActiveOrganization();
    const { user } = await renderApp("/");
    await user.type(await nameField(), "Alex");
    // Another tab joined one
    Object.assign(server, { organizations: [acme], activeId: acme.id });
    server.override = (path) =>
      path === "/organization/list" ? failure(503) : undefined;
    returnToTab();
    await screen.findByText(/^Couldn’t refresh/);
    expect(await nameField()).toHaveValue("Alex");
    server.override = undefined;
    await user.click(
      screen.getByRole("button", { name: "Retry loading organizations" }),
    );
    await findSwitcher("Acme Inc");
  });

  it("recovers when only the session missed another tab’s sign-in", async () => {
    startWithoutActiveOrganization({ user: alex });
    const { user } = await renderApp("/");
    await nameField();
    server.user = sam;
    server.override = (path) =>
      path === "/get-session" ? failure(503) : undefined;
    returnToTab();
    const retry = await screen.findByRole("button", {
      name: "Retry loading organizations",
    });
    await settle();
    server.override = undefined;
    await user.click(retry);
    expect(await screen.findByText(sam.email)).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
  });

  it("is not locked by what the previous user left behind", async () => {
    startWithoutActiveOrganization({ user: alex });
    const { user } = await renderApp("/");
    await nameField();
    const release = hold("/update-user");
    await user.click(submitButton());
    await screen.findByRole("button", { name: "Creating..." });
    server.user = sam;
    server.override = undefined;
    returnToTab();
    await screen.findByText(sam.email);
    await nameField();
    await user.click(submitButton());
    await findSwitcher("Sam Lee’s organization");
    release();
    await settle();
    expect(server.organizations).toHaveLength(1);
  });

  it("keeps the focus on the page after a successful retry", async () => {
    startWithoutActiveOrganization();
    const { user } = await renderApp("/");
    await nameField();
    server.override = (path) =>
      path === "/organization/list" ? failure(503) : undefined;
    returnToTab();
    const retry = await screen.findByRole("button", {
      name: "Retry loading organizations",
    });
    server.override = undefined;
    await user.click(retry);
    await waitFor(() => expect(retry).not.toBeInTheDocument());
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("learns why the last organization is gone", async () => {
    startWithoutActiveOrganization({ organizations: [acme] });
    const { user } = await renderApp("/");
    const option = await screen.findByRole("button", { name: "Acme Inc" });
    server.organizations = [];
    await user.click(option);
    expect(await nameField()).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Server error");
  });

  it("does not leave a draft to the next user, or create anything for them", async () => {
    startWithoutActiveOrganization({ user: alex });
    const { user } = await renderApp("/");
    await nameField();
    server.user = { ...sam, name: "" };
    await user.click(submitButton());
    // Refused, and the refetch then finds the other user
    await waitFor(async () => expect(await nameField()).toHaveValue(""));
    expect(await screen.findByText(sam.email)).toBeVisible();
    expect(server.organizations).toEqual([]);
  });

  it("leaves when another tab has finished", async () => {
    startWithoutActiveOrganization();
    await renderApp("/settings/members");
    await nameField();
    server.organizations = [acme];
    server.activeId = acme.id;
    returnToTab();
    await findSwitcher("Acme Inc");
    expect(await screen.findByText("Priya Shah")).toBeVisible();
  });
});

describe("an invited user", () => {
  const received = [
    {
      id: "inv_harbor",
      organizationId: harbor.id,
      organizationName: harbor.name,
    },
  ];
  const invited = () =>
    startWithoutActiveOrganization({ received, invitedEmail: alex.email });

  it.each(["/settings/billing?tab=billing", "/"])(
    "sees the invitation first, and returns to %s",
    async (path) => {
      invited();
      const { user, router } = await renderApp(path);
      await screen.findByRole("heading", { name: "You’re invited" });
      expect(
        screen.queryByRole("textbox", { name: "Organization name" }),
      ).not.toBeInTheDocument();

      await user.click(screen.getByRole("link", { name: "Harbor Co" }));
      await user.click(
        await screen.findByRole("button", { name: "Accept invitation" }),
      );
      await findSwitcher("Harbor Co");
      expect(router.state.location.href).toBe(path);
    },
  );

  it("opens an invitation link without passing through onboarding", async () => {
    startWithoutActiveOrganization({ invitedEmail: alex.email });
    const { user, router } = await renderApp("/invite/harbor");
    await user.click(
      await screen.findByRole("button", { name: "Accept invitation" }),
    );
    await findSwitcher("Harbor Co");
    expect(router.state.location.href).toBe("/settings/members");
    expect(requestsTo("invitation.listReceived")).toHaveLength(0);
  });

  it("gets the form after declining", async () => {
    invited();
    const { user } = await renderApp("/settings/billing");
    await user.click(await screen.findByRole("link", { name: "Harbor Co" }));
    await user.click(await screen.findByRole("button", { name: "Decline" }));
    await user.click(await screen.findByRole("link", { name: "Continue" }));
    await user.type(await nameField(), "Alex");
    expect(screen.queryByText("Harbor Co")).not.toBeInTheDocument();
    await user.click(submitButton());
    await screen.findByRole("heading", { name: "Billing" });
  });

  it("can create an organization instead, and starts in the form", async () => {
    invited();
    const { user } = await renderApp("/");
    await user.click(
      await screen.findByRole("button", { name: "Create a new organization" }),
    );
    expect(await nameField()).toHaveFocus();
    await user.keyboard("Alex{Enter}");
    await findSwitcher("Alex’s organization");
  });

  // The creation would switch away from the organization joined meanwhile.
  it("cannot open an invitation while creating an organization", async () => {
    invited();
    const { user, router } = await renderApp("/settings/billing");
    await user.click(
      await screen.findByRole("button", { name: "Create a new organization" }),
    );
    const release = hold("/organization/create");
    await user.keyboard("Alex{Enter}");
    await screen.findByRole("button", { name: "Creating..." });

    const link = screen.getByRole("link", { name: "Harbor Co" });
    await user.click(link);
    act(() => link.focus());
    await user.keyboard("{Enter}");
    expect(router.state.location.pathname).toBe("/onboarding");

    release();
    await findSwitcher("Alex’s organization");
  });

  // The acceptance would switch away from whatever the user picked meanwhile.
  it.each(["switch", "create"])(
    "cannot %s after going back from an invitation being accepted",
    async (action) => {
      invited();
      if (action === "switch") server.organizations = [acme];
      const { user, router } = await renderApp(
        "/onboarding?returnTo=%2Fsettings%2Fbilling",
      );
      await user.click(await screen.findByRole("link", { name: "Harbor Co" }));
      const release = hold("/organization/accept-invitation");
      await user.click(
        await screen.findByRole("button", { name: "Accept invitation" }),
      );
      await act(async () => router.history.back());

      if (action === "switch") {
        await user.click(
          await screen.findByRole("button", { name: "Acme Inc" }),
        );
      } else {
        await user.click(
          await screen.findByRole("button", {
            name: "Create a new organization",
          }),
        );
        await user.keyboard("Alex{Enter}");
      }
      await settle();
      expect(requestsTo("/organization/set-active")).toHaveLength(0);
      expect(requestsTo("/organization/create")).toHaveLength(0);

      release();
      await findSwitcher("Harbor Co");
      expect(router.state.location.pathname).toBe("/settings/billing");
    },
  );

  it("cannot accept or create again while a creation left behind goes on", async () => {
    invited();
    const { user, router } = await renderApp("/onboarding");
    await user.click(await screen.findByRole("link", { name: "Harbor Co" }));
    await screen.findByRole("button", { name: "Accept invitation" });
    await act(async () => router.history.back());
    await user.click(
      await screen.findByRole("button", { name: "Create a new organization" }),
    );
    const release = hold("/organization/create");
    await user.keyboard("Alex{Enter}");
    await screen.findByRole("button", { name: "Creating..." });

    await act(async () => router.history.forward());
    await user.click(
      await screen.findByRole("button", { name: "Accept invitation" }),
    );
    await act(async () => router.history.back());
    await user.click(
      await screen.findByRole("button", { name: "Create a new organization" }),
    );
    await user.keyboard("{Enter}");
    await settle();
    expect(requestsTo("/organization/accept-invitation")).toHaveLength(0);
    expect(requestsTo("/organization/create")).toHaveLength(1);

    release();
    await findSwitcher("Alex’s organization");
    expect(server.organizations).toHaveLength(1);
  });

  it("gets to the page asked for when the session fails after joining", async () => {
    invited();
    const { user, router } = await renderApp(
      "/invite/harbor?returnTo=%2Fsettings%2Fbilling",
    );
    const accept = await screen.findByRole("button", {
      name: "Accept invitation",
    });
    server.override = (path) =>
      path === "/get-session" ? failure(503) : undefined;
    await user.click(accept);
    await screen.findByRole("heading", { name: "Something went wrong" });
    await settle();
    server.override = undefined;
    await user.click(screen.getByRole("button", { name: "Try Again" }));
    await findSwitcher("Harbor Co");
    expect(router.state.location.pathname).toBe("/settings/billing");
  });

  it("gets to the page asked for when the session ends after joining", async () => {
    invited();
    const { user, router } = await renderApp(
      "/invite/harbor?returnTo=%2Fsettings%2Fbilling",
    );
    const accept = await screen.findByRole("button", {
      name: "Accept invitation",
    });
    server.override = (path) =>
      path === "/get-session" ? Response.json(null) : undefined;
    await user.click(accept);
    await waitFor(() =>
      expect(router.state.location.href).toBe(
        "/login?returnTo=%2Fsettings%2Fbilling",
      ),
    );
  });

  it.each(["/organization/list", "/organization/accept-invitation"])(
    "gets to the page asked for when the session ends during %s",
    async (path) => {
      invited();
      const { user, router } = await renderApp(
        "/invite/harbor?returnTo=%2Fsettings%2Fbilling",
      );
      const accept = await screen.findByRole("button", {
        name: "Accept invitation",
      });
      const release = hold(path);
      await user.click(accept);
      await waitFor(() => expect(requestsTo(path)).not.toHaveLength(0));
      await settle();
      const held = server.override;
      server.override = (requested) =>
        requested === "/get-session" ? Response.json(null) : held?.(requested);
      returnToTab();
      await waitFor(() =>
        expect(router.state.location.pathname).toBe("/login"),
      );
      release();
      await waitFor(() =>
        expect(router.state.location.href).toBe(
          "/login?returnTo=%2Fsettings%2Fbilling",
        ),
      );
    },
  );

  it("keeps the return link of another page when the session ends after joining", async () => {
    invited();
    const { user, router } = await renderApp(
      "/invite/harbor?returnTo=%2Fsettings%2Fbilling",
    );
    const accept = await screen.findByRole("button", {
      name: "Accept invitation",
    });
    const release = hold("/organization/accept-invitation");
    await user.click(accept);
    await act(() => router.navigate({ to: "/onboarding" }));
    const held = server.override;
    server.override = (path) =>
      path === "/get-session" ? Response.json(null) : held?.(path);
    returnToTab();
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    release();
    await settle();
    expect(router.state.location.href).toBe("/login?returnTo=%2Fonboarding");
  });

  it.each(["accept", "reject"])(
    "is not held back when the previous user’s %s is still under way",
    async (answer) => {
      invited();
      const { user } = await renderApp("/invite/harbor");
      const release = hold(`/organization/${answer}-invitation`);
      await user.click(
        await screen.findByRole("button", {
          name: answer === "accept" ? "Accept invitation" : "Decline",
        }),
      );
      server.user = sam;
      returnToTab();
      await screen.findByRole("heading", {
        name: "This invitation is for another account",
      });
      release();
      await settle();
    },
  );

  it("can tell apart organizations with the same name", async () => {
    invited();
    server.organizations = [{ ...acme, name: harbor.name }];
    await renderApp("/onboarding");
    const suffix = (id: string) => `Harbor Co (${id.slice(-6)})`;
    expect(
      await screen.findByRole("link", { name: suffix(harbor.id) }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: suffix(acme.id) })).toBeVisible();
  });

  it("is not offered an invitation declined just before coming back", async () => {
    invited();
    const { user, router } = await renderApp("/onboarding");
    await user.click(await screen.findByRole("link", { name: "Harbor Co" }));
    const release = hold("/organization/reject-invitation");
    await user.click(await screen.findByRole("button", { name: "Decline" }));
    await act(async () => router.history.back());
    await screen.findByRole("link", { name: "Harbor Co" });
    release();
    expect(await nameField()).toBeVisible();
    expect(screen.queryByText("Harbor Co")).not.toBeInTheDocument();
  });

  it("learns that a later check for invitations failed", async () => {
    startWithoutActiveOrganization();
    await renderApp("/");
    await nameField();
    server.override = (path) =>
      path === "/api/trpc/invitation.listReceived" ? failure(503) : undefined;
    returnToTab();
    expect(await screen.findByText(/^Couldn’t check/)).toBeVisible();
    expect(await nameField()).toBeVisible();
  });

  it("can create an organization when the invitation is not valid", async () => {
    startWithoutActiveOrganization();
    const { user } = await renderApp("/invite/harbor");
    await screen.findByRole("heading", {
      name: "This invitation is no longer valid",
    });
    await user.click(screen.getByRole("link", { name: "Continue" }));
    expect(await nameField()).toBeVisible();
  });

  it("can create an organization when the invitations do not load", async () => {
    invited();
    server.override = (path) =>
      path === "/api/trpc/invitation.listReceived" ? failure(503) : undefined;
    const { user } = await renderApp("/");
    await user.type(await nameField(), "Alex");
    expect(await screen.findByText(/^Couldn’t check/)).toBeVisible();

    server.override = undefined;
    await user.click(
      screen.getByRole("button", { name: "Retry checking for invitations" }),
    );
    await screen.findByRole("link", { name: "Harbor Co" });
    // What was typed stays
    expect(await nameField()).toHaveValue("Alex");
    await user.click(submitButton());
    await findSwitcher("Alex’s organization");
  });
});

it("asks a guest to sign in instead of offering a form the API refuses", async () => {
  startWithoutActiveOrganization({ user: { ...alex, isAnonymous: true } });
  await renderApp("/");
  await screen.findByRole("heading", { name: "Create an account to continue" });
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});

it("settles after a redirect instead of asking again and again", async () => {
  startWithoutActiveOrganization();
  await renderApp("/");
  await nameField();
  await settle();
  const before = fetchMock.mock.calls.length;
  await act(() => settle());
  expect(fetchMock.mock.calls.length).toBe(before);
  expect(requestsTo("/get-session").length).toBeLessThan(6);
});

it("opens the page after login once, so that Back does not stay on it", async () => {
  server.user = null;
  const { router, user } = await renderApp(
    "/login?returnTo=%2Fsettings%2Fbilling",
  );
  await user.click(screen.getByRole("button", { name: /with email/ }));
  await user.type(screen.getByRole("textbox"), "alex@example.com{Enter}");
  const opened: string[] = [];
  router.subscribe("onBeforeNavigate", ({ toLocation }) => {
    opened.push(toLocation.pathname);
  });
  await user.type(await screen.findByRole("textbox"), "123456{Enter}");
  await findSwitcher("Acme Inc");
  await settle();
  expect(opened.filter((path) => path === "/settings/billing")).toHaveLength(1);
});
