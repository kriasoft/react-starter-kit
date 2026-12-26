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
  hold,
  expectAnnouncement,
  pickOrganization,
  returnToTab,
  settle,
  fetchMock,
} from "#components/test-app";

it("lists organizations by name, and checks the current one", async () => {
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
it("focuses the current organization when the menu opens", async () => {
  const { user } = await renderApp("/northwind/settings/members");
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
  const { user, router } = await renderApp();
  const button = await findSwitcher("Acme Inc");
  button.focus();
  await user.keyboard("{Enter}{Enter}");

  await waitFor(() =>
    expect(screen.queryByRole("menu")).not.toBeInTheDocument(),
  );
  expect(button).toHaveFocus();
  expect(router.state.location.pathname).toBe("/acme/settings/members");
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

it("switches to an organization, keeping the section but not the search params", async () => {
  const { user, router } = await renderApp("/acme/settings/members?tab=1");
  await screen.findByText("Priya Shah");
  const release = hold("/organization/list-members");
  await pickOrganization(user, "Acme Inc", "Northwind Labs");

  expect(await findSwitcher("Northwind Labs")).toHaveFocus();
  await expectAnnouncement("Switched to Northwind Labs");
  expect(
    await screen.findByText("People with access to Northwind Labs."),
  ).toBeVisible();
  // Not even until the members arrive
  expect(screen.queryByText("Priya Shah")).not.toBeInTheDocument();
  release();
  expect(await screen.findByText("Dana Ortiz")).toBeVisible();
  expect(router.state.location.href).toBe("/northwind/settings/members");

  act(() => router.history.back());
  await findSwitcher("Acme Inc");
  expect(await screen.findByText("Priya Shah")).toBeVisible();
  expect(router.state.location.href).toBe("/acme/settings/members?tab=1");
  await expectAnnouncement("Switched to Acme Inc");
  act(() => router.history.forward());
  await findSwitcher("Northwind Labs");
});

it("links to the same page of the other organization", async () => {
  const { user } = await renderApp("/acme");
  const hrefOf = async (path: string) => {
    await user.click(await findSwitcher("Acme Inc"));
    const item = screen.getByRole("menuitemradio", { name: "Northwind Labs" });
    expect(item).toHaveAttribute("href", path);
    await user.keyboard("{Escape}");
  };
  await hrefOf("/northwind");
  await user.click(screen.getByRole("link", { name: "Settings" }));
  // The personal settings have no counterpart
  await screen.findByRole("heading", { name: "Account" });
  await hrefOf("/northwind/settings");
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

it("does not give the next user the draft of the previous one", async () => {
  const { user } = await renderApp();
  const openDialog = async () => {
    await user.click(await findSwitcher("Acme Inc"));
    await user.click(
      screen.getByRole("menuitem", { name: "Create organization" }),
    );
    return screen.findByRole("textbox", { name: "Organization name" });
  };
  await user.type(await openDialog(), "Harbor");

  // The same user keeps it
  returnToTab();
  await settle();
  expect(
    screen.getByRole("textbox", { name: "Organization name" }),
  ).toHaveValue("Harbor");

  server.user = sam;
  returnToTab();
  await screen.findByText("sam@example.com");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(await openDialog()).toHaveValue("");
});

it("shows no organization once the user turns out to be signed out", async () => {
  await renderApp();
  await findSwitcher("Acme Inc");
  const login = Promise.withResolvers<Response>();
  // Keeps the page up, because the login page loads this first
  server.override = (path) =>
    path.startsWith("/api/trpc/config") ? login.promise : undefined;
  server.user = null;
  returnToTab();

  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: /^Switch organization/ }),
    ).not.toBeInTheDocument(),
  );
  expect(screen.getByText("Loading...")).toBeVisible();
  login.resolve(Response.json([{ result: { data: [] } }]));
  await waitFor(() =>
    expect(screen.queryByText("Loading...")).not.toBeInTheDocument(),
  );
});
