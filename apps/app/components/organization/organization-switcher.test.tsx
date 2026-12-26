import { onlineManager } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";

import {
  acme,
  northwind,
  sam,
  server,
  failure,
  renderApp,
  findSwitcher,
  expectAnnouncement,
  goOffline,
  goOnline,
  recordAnnouncements,
  hold,
  pickOrganization,
  returnToTab,
  rosterOf,
  settle,
  fetchMock,
} from "#components/test-app";

/** The notice of a failed switch, saying nothing about where the user is. */
async function findAlertWithoutLocation() {
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Couldn’t switch to Northwind Labs.");
  expect(alert).not.toHaveTextContent("You’re");
  expect(
    within(alert).getByRole("button", { name: "Try again" }),
  ).toBeVisible();
  return alert;
}

it("lists organizations by name, and checks the active one", async () => {
  const { user } = await renderApp();
  await user.click(await findSwitcher("Acme Inc"));

  const items = screen.getAllByRole("menuitemradio");
  expect(items).toHaveLength(2);
  expect(items[0]).toHaveAccessibleName("Acme Inc");
  expect(items[1]).toHaveAccessibleName("Northwind Labs");
  expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual([
    "true",
    "false",
  ]);
  expect(
    screen.getByRole("menuitem", { name: "Create organization" }),
  ).toBeVisible();
});

// Not the first item, which Radix would focus
it("focuses the active organization when the menu opens", async () => {
  server.activeId = northwind.id;
  const { user } = await renderApp();
  const button = await findSwitcher("Northwind Labs");

  for (const open of [
    () => user.click(button),
    async () => {
      button.focus();
      await user.keyboard("{Enter}");
    },
  ]) {
    await open();
    const item = await screen.findByRole("menuitemradio", {
      name: "Northwind Labs",
    });
    await waitFor(() => expect(item).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(button).toHaveFocus());
  }
});

it("keeps a compound emoji intact in the organization avatar", async () => {
  const name = "👩🏽‍💻 Studio";
  server.organizations = [{ ...acme, name }];
  await renderApp();
  const trigger = await findSwitcher(name);
  expect(within(trigger).getByText("👩🏽‍💻")).toBeInTheDocument();
});

it("keeps the organization when Enter is pressed twice", async () => {
  const { user } = await renderApp();
  const button = await findSwitcher("Acme Inc");
  button.focus();
  await user.keyboard("{Enter}{Enter}");

  await waitFor(() =>
    expect(screen.queryByRole("menu")).not.toBeInTheDocument(),
  );
  expect(button).toHaveFocus();
  expect(server.activeId).toBe(acme.id);
  expect(
    fetchMock.mock.calls.filter(([input]) =>
      String(input).endsWith("/set-active"),
    ),
  ).toEqual([]);
});

it("does not highlight the current organization when the pointer leaves an item", async () => {
  const { user } = await renderApp();
  await user.click(await findSwitcher("Acme Inc"));
  const item = screen.getByRole("menuitemradio", { name: "Northwind Labs" });
  await user.hover(item);
  expect(item).toHaveFocus();
  await user.hover(screen.getByText("Organizations"));
  expect(screen.getByRole("menu")).toHaveFocus();
});

it("finds an item by typing its name, and wraps the arrow keys", async () => {
  const { user } = await renderApp();
  (await findSwitcher("Acme Inc")).focus();
  await user.keyboard("{Enter}");
  await screen.findByRole("menu");

  await user.keyboard("no");
  await waitFor(() =>
    expect(
      screen.getByRole("menuitemradio", { name: "Northwind Labs" }),
    ).toHaveFocus(),
  );

  await user.keyboard("{Home}{ArrowUp}");
  await waitFor(() =>
    expect(
      screen.getByRole("menuitem", { name: "Create organization" }),
    ).toHaveFocus(),
  );
});

it("switches to an organization, keeping the page and the old name meanwhile", async () => {
  const { user, router } = await renderApp();
  await screen.findByText("Priya Shah");
  // The session request that follows, during which its cache is empty
  const release = hold("/get-session");
  await pickOrganization(user, "Acme Inc", "Northwind Labs");

  await screen.findByText("Loading...");
  const button = await findSwitcher("Acme Inc");
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button).toHaveFocus();
  await expectAnnouncement("Switching to Northwind Labs");
  await user.click(button);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();

  release();
  expect(await findSwitcher("Northwind Labs")).toHaveFocus();
  await expectAnnouncement("Switched to Northwind Labs");
  expect(
    await screen.findByText("People with access to Northwind Labs."),
  ).toBeVisible();
  expect(await screen.findByText("Dana Ortiz")).toBeVisible();
  expect(screen.queryByText("Priya Shah")).not.toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/settings/members");
});

it("stays in the current organization when a switch fails, and retries", async () => {
  const { user } = await renderApp();
  server.override = (path) =>
    path === "/organization/set-active" ? failure(500) : undefined;
  await pickOrganization(user, "Acme Inc", "Northwind Labs");

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(
    "Couldn’t switch to Northwind Labs. You’re in Acme Inc.",
  );
  await findSwitcher("Acme Inc");
  expect(screen.getByText("People with access to Acme Inc.")).toBeVisible();

  server.override = undefined;
  await user.click(within(alert).getByRole("button", { name: "Try again" }));
  expect(await findSwitcher("Northwind Labs")).toHaveFocus();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("does not claim where the user is when the session is unreachable too", async () => {
  const { user } = await renderApp();
  server.override = () => failure(500);
  await pickOrganization(user, "Acme Inc", "Northwind Labs");

  await findAlertWithoutLocation();
  expect(screen.getByRole("heading", { name: "Members" })).toBeVisible();
});

it("leaves for onboarding when access to the picked organization is gone, and comes back", async () => {
  const { user, router } = await renderApp();
  await findSwitcher("Acme Inc");
  server.organizations = [acme];
  await pickOrganization(user, "Acme Inc", "Northwind Labs");

  await screen.findByRole("heading", { name: "Choose an organization" });
  expect(router.state.location.search).toEqual({
    returnTo: "/settings/members",
  });
  expect(
    screen.queryByRole("button", { name: "Northwind Labs" }),
  ).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Acme Inc" }));
  await findSwitcher("Acme Inc");
  expect(router.state.location.pathname).toBe("/settings/members");
});

// The notice belongs to the page it appeared on
it("drops the failure notice when the user leaves the page", async () => {
  const { user } = await renderApp();
  server.override = (path) =>
    path === "/organization/set-active" ? failure(500) : undefined;
  await pickOrganization(user, "Acme Inc", "Northwind Labs");
  const alert = await screen.findByRole("alert");

  await user.click(screen.getByRole("link", { name: "Account" }));
  await waitFor(() => expect(alert).not.toBeInTheDocument());
});

it("offers a retry when the organization list is refused, and does not retry by itself", async () => {
  server.override = (path) =>
    path === "/organization/list" ? failure(403) : undefined;
  const { user } = await renderApp();

  expect(
    screen.getByRole("heading", { name: "Something went wrong" }),
  ).toBeVisible();
  await settle();
  expect(
    fetchMock.mock.calls.filter(([input]) =>
      String(input).endsWith("/organization/list"),
    ),
  ).toHaveLength(1);

  server.override = undefined;
  await user.click(screen.getByRole("button", { name: "Try Again" }));
  await findSwitcher("Acme Inc");
});

it("tells apart organizations with ambiguous names", async () => {
  server.organizations = [
    acme,
    {
      id: "org_aaaaaaaaaa8e8rv0",
      name: "acme  inc ",
      slug: "a",
      role: "owner",
    },
    northwind,
  ];
  const { user } = await renderApp();

  expect(
    await screen.findByText("People with access to Acme Inc (tz7a1c)."),
  ).toBeVisible();
  // Next to the field too: the heading can be scrolled away
  expect(
    await screen.findByRole("textbox", { name: "Email address" }),
  ).toHaveAccessibleDescription(
    /^Invite people to Acme Inc \(tz7a1c\) as members\./,
  );
  await user.click(await findSwitcher("Acme Inc (tz7a1c)"));
  for (const name of ["Acme Inc tz7a1c", "acme inc 8e8rv0", "Northwind Labs"]) {
    expect(screen.getByRole("menuitemradio", { name })).toBeVisible();
  }
});

it("returns focus to the switcher however the menu is dismissed", async () => {
  const { user } = await renderApp();
  const trigger = await findSwitcher("Acme Inc");
  expect(trigger).toHaveAttribute("aria-haspopup", "menu");
  for (const keys of ["{Escape}", "{Tab}", "{Shift>}{Tab}{/Shift}"]) {
    await user.click(trigger);
    await screen.findByRole("menu");
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await user.keyboard(keys);
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  }
});

it("does not claim where the user is while offline", async () => {
  const { user } = await renderApp();
  await findSwitcher("Acme Inc");
  goOffline();
  await pickOrganization(user, "Acme Inc", "Northwind Labs");

  const alert = await findAlertWithoutLocation();
  goOnline();
  await waitFor(() => expect(alert).toHaveTextContent("You’re in Acme Inc."));
});

it.each([
  { cached: "Acme Inc", madeByAnotherTab: false },
  { cached: "Northwind Labs", madeByAnotherTab: true },
])(
  "does not trust a cached session in $cached while reconnecting",
  async ({ cached, madeByAnotherTab }) => {
    const { user } = await renderApp();
    const response = Promise.withResolvers<Response>();
    server.override = (path) =>
      path === "/organization/set-active" ? response.promise : undefined;
    await pickOrganization(user, "Acme Inc", "Northwind Labs");
    if (madeByAnotherTab) {
      server.activeId = northwind.id;
      returnToTab();
    }
    await findSwitcher(cached);
    goOffline();
    response.resolve(failure(503));
    await findAlertWithoutLocation();

    server.activeId = acme.id;
    const release = hold("/get-session");
    fetchMock.mockClear();
    act(() => onlineManager.setOnline(true));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).endsWith("/get-session"),
        ),
      ).toBe(true),
    );
    await settle();
    await findAlertWithoutLocation();

    release();
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn’t switch to Northwind Labs. You’re in Acme Inc.",
      ),
    );
  },
);

it("does not stay in a refused organization that another tab had just picked", async () => {
  const { user } = await renderApp();
  const release = hold("/organization/set-active");
  await pickOrganization(user, "Acme Inc", "Northwind Labs");
  server.activeId = northwind.id;
  returnToTab();
  await findSwitcher("Northwind Labs");
  server.organizations = [acme];
  release();

  await screen.findByRole("heading", { name: "Choose an organization" });
  expect(
    screen.queryByRole("button", { name: "Northwind Labs" }),
  ).not.toBeInTheDocument();
});

it("does not take a cached session for proof that a failed switch worked", async () => {
  const { user } = await renderApp();
  const refusal = Promise.withResolvers<Response>();
  server.override = (path) =>
    path === "/organization/set-active" ? refusal.promise : undefined;
  await pickOrganization(user, "Acme Inc", "Northwind Labs");
  // Another tab makes the same switch, and then everything fails
  server.activeId = northwind.id;
  returnToTab();
  await findSwitcher("Northwind Labs");
  server.override = () => failure(503);
  refusal.resolve(failure(503));

  await findAlertWithoutLocation();
  await settle();
  expect(screen.getByRole("alert")).toBeVisible();

  // Retrying works too, although the cached session is already there
  server.override = undefined;
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() =>
    expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
  );
});

it("does not offer a refused organization when the session fails as well", async () => {
  const { user } = await renderApp();
  await findSwitcher("Acme Inc");
  server.organizations = [acme];
  server.override = (path) => {
    if (path === "/get-session") return failure(503);
    return path === "/organization/set-active"
      ? failure(403, "USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION")
      : undefined;
  };
  await pickOrganization(user, "Acme Inc", "Northwind Labs");

  expect(await screen.findByRole("alert")).toHaveTextContent(
    /^You no longer have access to Northwind Labs\.$/,
  );
  await user.click(await findSwitcher("Acme Inc"));
  expect(screen.getByRole("menuitemradio", { name: "Acme Inc" })).toBeVisible();
  expect(
    screen.queryByRole("menuitemradio", { name: "Northwind Labs" }),
  ).not.toBeInTheDocument();
});

it("does not offer a refused organization when the list fails as well", async () => {
  const { user } = await renderApp();
  await findSwitcher("Acme Inc");
  server.organizations = [acme];
  server.override = (path) => {
    if (path === "/organization/list") return failure(503);
    if (path !== "/organization/set-active") return undefined;
    // Another tab has picked Acme again by the time of the refetch
    server.activeId = acme.id;
    return failure(403, "USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION");
  };
  await pickOrganization(user, "Acme Inc", "Northwind Labs");

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "You no longer have access to Northwind Labs. You’re in Acme Inc.",
  );
  await user.click(await findSwitcher("Acme Inc"));
  expect(screen.getByRole("menuitemradio", { name: "Acme Inc" })).toBeVisible();
  expect(
    screen.queryByRole("menuitemradio", { name: "Northwind Labs" }),
  ).not.toBeInTheDocument();
});

it("does not reset the next user's session when a switch completes late", async () => {
  const { user, queryClient } = await renderApp();
  const response = Promise.withResolvers<Response>();
  server.override = (path) =>
    path === "/organization/set-active" ? response.promise : undefined;
  await pickOrganization(user, "Acme Inc", "Northwind Labs");

  server.user = sam;
  returnToTab();
  await screen.findByText("sam@example.com");
  fetchMock.mockClear();
  response.resolve(Response.json(northwind));
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  expect(
    fetchMock.mock.calls.filter(([input]) =>
      String(input).endsWith("/get-session"),
    ),
  ).toEqual([]);
});

it("gives the next user neither the draft nor the failed switch of the previous one", async () => {
  const { user } = await renderApp();
  server.override = (path) =>
    path === "/organization/set-active" ? failure(500) : undefined;
  await pickOrganization(user, "Acme Inc", "Northwind Labs");
  await screen.findByRole("alert");
  await user.click(await findSwitcher("Acme Inc"));
  await user.click(
    screen.getByRole("menuitem", { name: "Create organization" }),
  );
  await user.type(await screen.findByRole("textbox"), "Harbor");

  // The same user keeps both
  returnToTab();
  await settle();
  expect(screen.getByRole("textbox")).toHaveValue("Harbor");
  expect(document.body).toHaveTextContent("Couldn’t switch to Northwind Labs.");

  server.user = sam;
  returnToTab();
  await screen.findByText("sam@example.com");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(document.body).not.toHaveTextContent("Couldn’t switch");

  await user.click(await findSwitcher("Acme Inc"));
  await user.click(
    screen.getByRole("menuitem", { name: "Create organization" }),
  );
  expect(await screen.findByRole("textbox")).toHaveValue("");
});

it("announces where the user is when another tab wins the switch", async () => {
  const { user } = await renderApp();
  await findSwitcher("Acme Inc");
  const announcements = recordAnnouncements();
  let sawSwitchRequest = false;
  server.override = (path) => {
    if (path === "/organization/set-active") sawSwitchRequest = true;
    else if (path === "/get-session" && sawSwitchRequest)
      server.activeId = acme.id;
    return undefined;
  };
  await pickOrganization(user, "Acme Inc", "Northwind Labs");

  await expectAnnouncement("Now in Acme Inc");
  expect(announcements()).not.toContain("Switched to Northwind Labs");
});

it("does not bring a failed switch back after another tab made it", async () => {
  const cedar = { id: "org_c", name: "Cedar", slug: "cedar", role: "owner" };
  server.organizations = [northwind, acme, cedar];
  server.members[cedar.id] = rosterOf(cedar);
  const { user } = await renderApp();
  server.override = (path) =>
    path === "/organization/set-active" ? failure(500) : undefined;
  await pickOrganization(user, "Acme Inc", "Northwind Labs");
  const alert = await screen.findByRole("alert");
  within(alert).getByRole("button", { name: "Try again" }).focus();

  // A notice that only changes its text keeps the focus
  server.override = () => failure(503);
  returnToTab();
  await waitFor(() => expect(alert).not.toHaveTextContent("You’re in"));
  await settle();
  expect(screen.getByRole("button", { name: "Try again" })).toHaveFocus();
  server.override = undefined;

  server.activeId = northwind.id;
  returnToTab();
  const button = await findSwitcher("Northwind Labs");
  expect(alert).not.toBeInTheDocument();
  await waitFor(() => expect(button).toHaveFocus());

  server.activeId = "org_c";
  returnToTab();
  await findSwitcher("Cedar");
  await settle();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("shows no organization once the user turns out to be signed out", async () => {
  const { user } = await renderApp();
  const login = Promise.withResolvers<Response>();
  server.override = (path) => {
    if (path === "/organization/set-active") {
      server.user = null;
      return failure(401);
    }
    // Keeps the page up, because the login page loads this first
    return path.startsWith("/api/trpc/config") ? login.promise : undefined;
  };
  await pickOrganization(user, "Acme Inc", "Northwind Labs");

  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: /^Switch organization/ }),
    ).not.toBeInTheDocument(),
  );
  expect(screen.getByText("Loading...")).toBeVisible();
  await settle();

  login.resolve(Response.json([{ result: { data: [] } }]));
  await waitFor(() =>
    expect(screen.queryByText("Loading...")).not.toBeInTheDocument(),
  );
});

it("completes a switch whose response was lost, without another session request", async () => {
  const { user } = await renderApp();
  let sawSessionRequest = false;
  server.override = (path) => {
    if (path === "/organization/set-active") {
      server.activeId = northwind.id;
      throw new TypeError("Failed to fetch");
    }
    if (path === "/get-session") {
      // Only the first request, which the recovery makes, gets through
      if (sawSessionRequest) return failure(500);
      sawSessionRequest = true;
    }
    return undefined;
  };
  await pickOrganization(user, "Acme Inc", "Northwind Labs");

  await expectAnnouncement("Switched to Northwind Labs");
  await findSwitcher("Northwind Labs");
  expect(
    await screen.findByText("People with access to Northwind Labs."),
  ).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("names the organization the page shows, even while a switch is pending", async () => {
  server.organizations = [
    northwind,
    acme,
    { id: "org_c", name: "Cedar", slug: "cedar", role: "owner" },
  ];
  const { user } = await renderApp();
  const release = hold("/organization/set-active");
  await pickOrganization(user, "Acme Inc", "Cedar");

  // Another tab switches in the meantime
  server.activeId = northwind.id;
  returnToTab();
  await screen.findByText("People with access to Northwind Labs.");
  await findSwitcher("Northwind Labs");

  release();
  await findSwitcher("Cedar");
});
