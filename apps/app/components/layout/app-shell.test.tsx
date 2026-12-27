/** @file The shell around the real pages: navigation, drawer, menus and focus. */

import { act, screen, waitFor, within } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";

import {
  acme,
  expectAnnouncement,
  failure,
  findSwitcher,
  hold,
  northwind,
  pickOrganization,
  renderApp,
  returnToTab,
  sam,
  server,
  settle,
} from "#components/test-app";
import { revalidateSession } from "#lib/queries/session";

const link = (name: string) => screen.getByRole("link", { name });
const findAccountMenu = () =>
  screen.findByRole("button", { name: /^Account menu/ });

/** Tests run as in development, which always links to billing. */
function stubProductionBuild() {
  vi.stubEnv("DEV", false);
  onTestFinished(() => void vi.unstubAllEnvs());
}

const initialWidth = window.innerWidth;

function resizeTo(width: number) {
  // Happy DOM reports a change only from its second resize on
  for (const next of [1281, width]) {
    act(() => {
      window.innerWidth = next;
      window.dispatchEvent(new Event("resize"));
    });
  }
  onTestFinished(() => void (window.innerWidth = initialWidth));
}

async function renderWithOpenDrawer(path: string) {
  const app = await renderApp(path);
  resizeTo(390);
  await app.user.click(screen.getByRole("button", { name: "Open sidebar" }));
  return app;
}

const expectDrawerOpen = (isOpen: boolean) =>
  expect(
    document.getElementById("app-sidebar")!.closest("[inert]") === null,
  ).toBe(isOpen);

it.each([
  { from: "/", to: "/acme", heading: "Welcome, Alex Kim" },
  { from: "/settings", to: "/settings/account", heading: "Account" },
  { from: "/acme/settings", to: "/acme/settings/general", heading: "General" },
])("redirects $from to $to", async ({ from, to, heading }) => {
  const { router } = await renderApp(from);
  await screen.findByRole("heading", { level: 1, name: heading });
  expect(router.state.location.pathname).toBe(to);
});

it("swaps the navigation for the settings, and moves the focus along", async () => {
  const { user } = await renderApp("/");
  await findSwitcher("Acme Inc");
  expect(screen.queryByRole("link", { name: "Members" })).toBeNull();

  link("Settings").focus();
  await user.keyboard("{Enter}");
  await screen.findByRole("heading", { level: 1, name: "Account" });
  await waitFor(() => expect(link("Account")).toHaveFocus());
  expect(link("Account")).toHaveAttribute("aria-current", "page");
  expect(screen.queryByRole("link", { name: "Dashboard" })).toBeNull();
  await findSwitcher("Acme Inc");

  link("Back to app").focus();
  await user.keyboard("{Enter}");
  await screen.findByRole("heading", { level: 1, name: /^Welcome/ });
  await waitFor(() => expect(link("Dashboard")).toHaveFocus());
});

it("opens the members from the switcher, whose next trigger takes the focus", async () => {
  const { user, router } = await renderApp("/");
  (await findSwitcher("Acme Inc")).focus();
  await user.keyboard("{Enter}");
  const item = await screen.findByRole("menuitem", { name: "Members" });
  act(() => item.focus());
  await user.keyboard("{Enter}");
  await screen.findByRole("heading", { level: 1, name: "Members" });
  expect(router.state.location.pathname).toBe("/acme/settings/members");
  const trigger = await findSwitcher("Acme Inc");
  await waitFor(() => expect(trigger).toHaveFocus());
});

it("stays in the section when switching, with the billing link in place", async () => {
  stubProductionBuild();
  const { user, router } = await renderApp("/acme/settings/billing");
  await screen.findByRole("link", { name: "Billing" });
  const release = hold("/api/trpc/billing.subscription");
  await pickOrganization(user, "Acme Inc", "Northwind Labs");
  await findSwitcher("Northwind Labs");
  expect(router.state.location.pathname).toBe("/northwind/settings/billing");
  expect(link("Billing")).toBeVisible();
  release();
  await screen.findByText(/^Only owners and admins of Northwind Labs/);
});

it("links to billing from the other settings once the API confirms it", async () => {
  stubProductionBuild();
  const release = hold("/api/trpc/billing.subscription");
  const { user } = await renderApp("/settings/account");
  await findSwitcher("Acme Inc");
  await settle();
  expect(screen.queryByRole("link", { name: "Billing" })).toBeNull();
  release();
  await user.click(await screen.findByRole("link", { name: "Billing" }));
  await screen.findByRole("heading", { level: 1, name: "Billing" });
});

it("does not bring billing back when a refetch fails after it was reported off", async () => {
  stubProductionBuild();
  server.isBillingEnabled = false;
  await renderApp("/");
  await screen.findByText("People in Acme Inc");
  await settle();
  server.override = (path) =>
    path === "/api/trpc/billing.subscription" ? failure(500) : undefined;
  returnToTab();
  await settle();
  expect(screen.queryByRole("link", { name: /^(Billing|Plan)/ })).toBeNull();
});

it("has no billing link without billing, and says so on a direct visit", async () => {
  stubProductionBuild();
  server.isBillingEnabled = false;
  await renderApp("/acme/settings/billing");
  await screen.findByText("Billing is not set up for this app.");
  expect(link("Members")).toBeVisible();
  expect(screen.queryByRole("link", { name: "Billing" })).toBeNull();
});

it("links to billing in development, where the page says how to set it up", async () => {
  server.isBillingEnabled = false;
  await renderApp("/acme/settings/billing");
  expect(
    await screen.findByRole("link", { name: "billing guide" }),
  ).toBeVisible();
  expect(link("Billing")).toBeVisible();
});

it("keeps the billing link when billing cannot be loaded", async () => {
  stubProductionBuild();
  server.override = (path) =>
    path === "/api/trpc/billing.subscription" ? failure(500) : undefined;
  await renderApp("/acme/settings/billing");
  await screen.findByText("Could not load billing.");
  expect(await screen.findByRole("link", { name: "Billing" })).toBeVisible();
});

it("shows who is signed in, and a saved name in the account menu too", async () => {
  const { user } = await renderApp("/settings/account");
  const main = within(screen.getByRole("main"));
  expect(main.getByText("Signed in as alex@example.com")).toBeVisible();
  expect(await findAccountMenu()).toHaveAccessibleName(
    "Account menu, Alex Kim, alex@example.com",
  );

  const name = main.getByRole("textbox", { name: "Name" });
  expect(name).toHaveValue("Alex Kim");
  await user.clear(name);
  await user.type(name, "Alex Stone");
  await user.click(main.getByRole("button", { name: "Save name" }));
  await main.findByText("Name saved.");
  expect(await findAccountMenu()).toHaveAccessibleName(
    "Account menu, Alex Stone, alex@example.com",
  );
});

it("changes the theme from the account menu, which stays open", async () => {
  onTestFinished(() => localStorage.clear());
  const { user } = await renderApp("/settings/account");
  await user.click(await findAccountMenu());
  await user.click(await screen.findByRole("menuitemradio", { name: "Dark" }));
  expect(screen.getByRole("menuitemradio", { name: "Dark" })).toBeChecked();
  expect(localStorage.getItem("theme")).toBe('"dark"');
  expect(screen.getByRole("menu")).toBeVisible();

  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(await findAccountMenu()).toHaveFocus();
  expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
});

it("moves through the theme row with the arrow keys, without closing the menu", async () => {
  onTestFinished(() => localStorage.clear());
  const { user } = await renderApp("/settings/account");
  const trigger = await findAccountMenu();
  trigger.focus();
  await user.keyboard("{Enter}");

  const account = await screen.findByRole("menuitem", { name: "Account" });
  await waitFor(() => expect(account).toHaveFocus());
  const group = screen.getByRole("group", { name: "Theme" });
  const light = within(group).getByRole("menuitemradio", { name: "Light" });
  const dark = within(group).getByRole("menuitemradio", { name: "Dark" });
  const system = within(group).getByRole("menuitemradio", { name: "System" });
  for (const [item, name] of [
    [light, "Light"],
    [dark, "Dark"],
    [system, "System"],
  ] as const) {
    expect(item).toHaveAttribute("aria-label", name);
    expect(item).toHaveAttribute("title", name);
  }

  await user.keyboard("{ArrowDown}");
  await waitFor(() => expect(light).toHaveFocus());
  await user.keyboard("{ArrowRight}");
  expect(dark).toHaveFocus();
  await user.keyboard("{ArrowRight}");
  expect(system).toHaveFocus();
  await user.keyboard("{ArrowRight}");
  expect(light).toHaveFocus();
  await user.keyboard("{ArrowLeft}");
  expect(system).toHaveFocus();

  const signOut = screen.getByRole("menuitem", { name: "Sign out" });
  await user.keyboard("{ArrowDown}");
  await waitFor(() => expect(signOut).toHaveFocus());
  await user.keyboard("{ArrowUp}");
  await waitFor(() => expect(system).toHaveFocus());
  await user.keyboard("{ArrowUp}");
  await waitFor(() => expect(dark).toHaveFocus());
  await user.keyboard("{ArrowUp}");
  await waitFor(() => expect(light).toHaveFocus());
  await user.keyboard("{ArrowUp}");
  await waitFor(() => expect(account).toHaveFocus());
  await user.keyboard("{ArrowDown}");
  await waitFor(() => expect(light).toHaveFocus());
  await user.keyboard("{ArrowDown}");
  await waitFor(() => expect(dark).toHaveFocus());
  await user.keyboard("{Enter}");
  expect(dark).toBeChecked();
  expect(localStorage.getItem("theme")).toBe('"dark"');
  expect(screen.getByRole("menu")).toBeVisible();

  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(trigger).toHaveFocus();
});

it("says so when signing out fails, and stays signed in", async () => {
  const { user, router } = await renderApp("/");
  server.override = (path) =>
    path === "/sign-out" ? failure(500, undefined, "Try later") : undefined;
  await user.click(await findAccountMenu());
  await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not sign out: Try later",
  );
  expect(router.state.location.pathname).toBe("/acme");
  expect(await findAccountMenu()).toHaveFocus();
});

it("shows a late sign-out failure on the next page, until the user leaves it", async () => {
  const { user } = await renderApp("/");
  const answer = Promise.withResolvers<Response>();
  server.override = (path) =>
    path === "/sign-out" ? answer.promise : undefined;
  await user.click(await findAccountMenu());
  await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
  await user.click(link("Settings"));
  await screen.findByRole("heading", { level: 1, name: "Account" });
  answer.resolve(failure(500));
  expect(await screen.findByText(/^Could not sign out/)).toBeVisible();

  await user.click(link("Back to app"));
  await screen.findByRole("heading", { level: 1, name: /^Welcome/ });
  expect(screen.queryByText(/^Could not sign out/)).toBeNull();
});

it("shows a late sign-out failure on the page once the drawer is closed", async () => {
  const { user } = await renderWithOpenDrawer("/");
  const answer = Promise.withResolvers<Response>();
  server.override = (path) =>
    path === "/sign-out" ? answer.promise : undefined;
  await user.click(await findAccountMenu());
  await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
  await user.click(screen.getByRole("button", { name: "Close sidebar" }));
  answer.resolve(failure(500));

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Could not sign out");
  expect(alert.closest("[inert]")).toBeNull();
  // The page is covered now, so the notice moves
  await user.click(screen.getByRole("button", { name: "Open sidebar" }));
  expect(screen.getByRole("alert").closest("[inert]")).toBeNull();
});

it.each([
  { path: "/", hasOrganization: true, hasSettings: false },
  { path: "/settings/account", hasOrganization: false, hasSettings: true },
  { path: "/acme/settings/members", hasOrganization: true, hasSettings: true },
])(
  "names what $path belongs to in the header",
  async ({ path, hasOrganization, hasSettings }) => {
    await renderApp(path);
    await findSwitcher("Acme Inc");
    resizeTo(390);
    const header = within(screen.getByRole("banner"));
    expect(header.queryByText("Acme Inc") !== null).toBe(hasOrganization);
    expect(header.queryByText("Settings") !== null).toBe(hasSettings);
  },
);

it("closes only the menu, then the drawer, with Escape", async () => {
  const { user } = await renderWithOpenDrawer("/");
  for (const findMenuTrigger of [
    () => findSwitcher("Acme Inc"),
    findAccountMenu,
  ]) {
    const trigger = await findMenuTrigger();
    await user.click(trigger);
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
    expectDrawerOpen(true);
  }
  await user.keyboard("{Escape}");
  expectDrawerOpen(false);
  expect(screen.getByRole("button", { name: "Open sidebar" })).toHaveFocus();
});

it("closes the drawer on a switch, and says where the user is", async () => {
  const { user } = await renderWithOpenDrawer("/acme/settings/members");
  await pickOrganization(user, "Acme Inc", "Northwind Labs");
  await expectAnnouncement("Switched to Northwind Labs");
  expectDrawerOpen(false);
  // The switcher itself is out of reach
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Open sidebar" })).toHaveFocus(),
  );
  expect(
    within(screen.getByRole("banner")).getByText("Northwind Labs"),
  ).toBeVisible();
});

it("returns from the create dialog to the page, not to the closed drawer", async () => {
  server.organizations = [acme, northwind];
  const { user } = await renderWithOpenDrawer("/");
  await user.click(await findSwitcher("Acme Inc"));
  await user.click(
    screen.getByRole("menuitem", { name: "Create organization" }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("textbox", { name: "Organization name" }),
    ).toHaveFocus(),
  );
  expectDrawerOpen(false);
  await user.keyboard("{Escape}");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Open sidebar" })).toHaveFocus(),
  );
});

it.each([
  { menu: "switcher", findMenuTrigger: () => findSwitcher("Acme Inc") },
  { menu: "account menu", findMenuTrigger: findAccountMenu },
])(
  "closes the $menu with the sidebar on a narrowed window",
  async ({ findMenuTrigger }) => {
    const { user } = await renderApp("/");
    await user.click(await findMenuTrigger());
    await screen.findByRole("menu");
    resizeTo(390);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open sidebar" }),
      ).toHaveFocus(),
    );
  },
);

it("does not reopen the account menu once the session has reloaded", async () => {
  const { user, queryClient, router } = await renderApp("/");
  await user.click(await findAccountMenu());
  await screen.findByRole("menu");
  const release = hold("/get-session");
  // As "Try Again" does after an expired session
  act(() => void revalidateSession(queryClient, router));
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  release();
  await findAccountMenu();
  await settle();
  expect(screen.queryByRole("menu")).toBeNull();
});

it("does not show the next user the failed sign-out of the previous one", async () => {
  const { user } = await renderApp("/");
  server.override = (path) => (path === "/sign-out" ? failure(500) : undefined);
  await user.click(await findAccountMenu());
  await user.click(screen.getByRole("menuitem", { name: "Sign out" }));
  await screen.findByText(/^Could not sign out/);

  // Another tab signs in as someone else
  server.user = sam;
  returnToTab();
  await screen.findByRole("button", { name: /^Account menu, Sam/ });
  expect(screen.queryByText(/^Could not sign out/)).toBeNull();
});

it("shows the page that Back and Forward lead to, not the drawer or its menu", async () => {
  const { user, router } = await renderApp("/");
  resizeTo(390);
  const openButton = () => screen.getByRole("button", { name: "Open sidebar" });
  await user.click(openButton());
  await user.click(link("Settings"));
  await screen.findByRole("heading", { level: 1, name: "Account" });

  await user.click(openButton());
  act(() => router.history.back());
  await screen.findByRole("heading", { level: 1, name: /^Welcome/ });
  expectDrawerOpen(false);
  expect(openButton()).toHaveFocus();

  await user.click(openButton());
  await user.click(await findAccountMenu());
  await screen.findByRole("menu");
  act(() => router.history.forward());
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await screen.findByRole("heading", { level: 1, name: "Account" });
  expectDrawerOpen(false);
  await waitFor(() => expect(openButton()).toHaveFocus());
});

it("marks the dashboard as open at a URL with a query", async () => {
  await renderApp("/acme?utm_source=mail");
  expect(
    await screen.findByRole("link", { name: "Dashboard" }),
  ).toHaveAttribute("aria-current", "page");
});

it("closes the drawer when the page follows a new slug", async () => {
  const consoleError = vi.spyOn(console, "error");
  const { router } = await renderWithOpenDrawer("/acme/settings/members");
  server.organizations = [{ ...acme, slug: "acme-labs" }];
  returnToTab();
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/acme-labs/settings/members"),
  );
  await waitFor(() => expectDrawerOpen(false));
  expect(screen.getByRole("button", { name: "Open sidebar" })).toHaveFocus();
  // React refuses to flush during the effect that follows the slug
  expect(consoleError).not.toHaveBeenCalled();
});

it("closes the switcher on Back, but leaves the sidebar beside the page open", async () => {
  // Between two settings pages, which keep the switcher mounted
  const { user, router } = await renderApp("/acme/settings/general");
  await user.click(link("Members"));
  await screen.findByRole("heading", { level: 1, name: "Members" });
  await user.click(await findSwitcher("Acme Inc"));
  await screen.findByRole("menu");
  act(() => router.history.back());
  await screen.findByRole("heading", {
    level: 1,
    name: "General",
    hidden: true,
  });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expectDrawerOpen(true);
});

it("keeps the drawer open when the page only reloads", async () => {
  const { router } = await renderWithOpenDrawer("/acme/settings/members");
  await act(() => router.invalidate());
  expectDrawerOpen(true);
});

it("names each page, and focuses its heading when the link that led there is gone", async () => {
  const { user } = await renderApp("/");
  const title = (page: string) =>
    waitFor(() =>
      expect(document.title).toBe(`${page} – ${import.meta.env.VITE_APP_NAME}`),
    );
  await title("Dashboard – Acme Inc");
  expect(document.body).toHaveFocus();

  (await screen.findByRole("link", { name: /^Members/ })).focus();
  await user.keyboard("{Enter}");
  const heading = await screen.findByRole("heading", {
    level: 1,
    name: "Members",
  });
  await waitFor(() => expect(heading).toHaveFocus());
  await title("Members – Acme Inc");

  // This link stays, and so does the focus
  link("Account").focus();
  await user.keyboard("{Enter}");
  await title("Account");
  expect(link("Account")).toHaveFocus();
});

it.each(["/acme/nope", "/settings/account/nope", "/onboarding/nope"])(
  "says at %s that the page is not found, outside every layout",
  async (path) => {
    await renderApp(path);
    await screen.findByRole("heading", {
      level: 1,
      name: "Page not found",
    });
    await waitFor(() => expect(document.title).toMatch(/^Page not found – /));
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(screen.queryByRole("navigation")).toBeNull();
  },
);

it("leaves the heading alone when Back returns to a scrolled page", async () => {
  const { user, router } = await renderApp("/acme/settings/members");
  await user.click(link("Back to app"));
  await screen.findByRole("heading", { level: 1, name: /^Welcome/ });
  act(() => (document.activeElement as HTMLElement).blur());
  // As the router restores it, which the test router does not
  screen.getByRole("main").scrollTop = 200;
  act(() => router.history.back());
  await screen.findByRole("heading", { level: 1, name: "Members" });
  await settle();
  expect(document.body).toHaveFocus();
});

it.each([
  { draft: "", isKept: false },
  { draft: "Harbor", isKept: true },
])(
  "on Back, keeps the create dialog only with a name: '$draft'",
  async ({ draft, isKept }) => {
    const { user, router } = await renderApp("/");
    await user.click(link("Settings"));
    await user.click(await findSwitcher("Acme Inc"));
    await user.click(
      screen.getByRole("menuitem", { name: "Create organization" }),
    );
    const input = await screen.findByRole("textbox", {
      name: "Organization name",
    });
    if (draft) await user.type(input, draft);

    act(() => router.history.back());
    await waitFor(() => expect(router.state.location.pathname).toBe("/acme"));
    await settle();
    if (isKept) {
      // Queried again, because a removed input would keep its value
      expect(
        screen.getByRole("textbox", { name: "Organization name" }),
      ).toHaveValue(draft);
    } else {
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      const trigger = await findSwitcher("Acme Inc");
      await waitFor(() => expect(trigger).toHaveFocus());
    }
  },
);

it("closes the drawer with Escape from outside the app too", async () => {
  const { user } = await renderWithOpenDrawer("/");
  // As the devtools do, which the drawer does not make inert
  const outside = document.body.appendChild(document.createElement("button"));
  onTestFinished(() => outside.remove());
  outside.focus();
  await user.keyboard("{Escape}");
  expectDrawerOpen(false);
});
