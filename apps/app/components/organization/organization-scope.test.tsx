/** @file What the pages show when the active organization, or access to it, changes. */

import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { expect, it } from "vitest";

import {
  acme,
  alex,
  northwind,
  sam,
  server,
  failure,
  renderApp,
  findTrigger,
  hold,
  pick,
  returnToTab,
  fetchMock,
} from "./test-app";

it("shows lost access to billing when the user returns to the tab", async () => {
  await renderApp("/settings");
  await screen.findByText("Manage the subscription for Acme Inc.");
  server.organizations = [northwind];
  returnToTab();
  await screen.findByText(/^You don’t have access to this organization/);
});

it.each([
  { path: "/settings", current: "Acme Inc", names: ["Manage Billing"] },
  {
    path: "/settings",
    current: "Personal",
    names: ["Upgrade to Starter", "Upgrade to Pro"],
  },
  { path: "/members", current: "Personal", names: ["Switch organization"] },
])(
  "locks what acts for $current on $path while the user is leaving it",
  async ({ path, current, names }) => {
    if (current === "Personal") server.activeId = null;
    const { user } = await renderApp(path);
    const buttons = await Promise.all(
      names.map((name) => screen.findByRole("button", { name })),
    );
    const gate = Promise.withResolvers<Response>();
    server.override = (requested) =>
      requested === "/organization/set-active" ? gate.promise : undefined;
    await pick(user, current, "Northwind Labs");
    for (const button of buttons) expect(button).toBeDisabled();

    gate.resolve(failure(500));
    await screen.findByText(/^Couldn’t switch/);
    for (const button of buttons) expect(button).toBeEnabled();
  },
);

it.each([
  { organizations: [], hint: "Create an organization" },
  { organizations: [acme], hint: "Switch to an organization" },
])(
  "points from the dashboard to Members: $hint",
  async ({ organizations, hint }) => {
    server.activeId = null;
    server.organizations = organizations;
    await renderApp("/");
    expect((await screen.findByText(hint)).closest("a")).toHaveAttribute(
      "href",
      "/members",
    );
  },
);

it("updates both dashboard cards on a switch", async () => {
  // Without a colleague, so that the counts differ
  server.organizations = [acme, { ...northwind, colleague: undefined }];
  const { user } = await renderApp("/");
  const findCard = async (description: string) =>
    (await screen.findByText(description)).closest("a");
  await screen.findByText("starter");
  expect(await findCard("People in Acme Inc")).toHaveTextContent("2");

  await pick(user, "Acme Inc", "Northwind Labs");
  await screen.findByText("pro");
  const members = await findCard("People in Northwind Labs");
  await waitFor(() => expect(members).toHaveTextContent("1"));
});

it("says whose subscription the billing card shows", async () => {
  const { user } = await renderApp("/settings");
  await screen.findByText("Manage the subscription for Acme Inc.");
  expect(screen.getByText("starter")).toBeVisible();
  expect(screen.getByRole("button", { name: "Manage Billing" })).toBeVisible();

  await pick(user, "Acme Inc", "Northwind Labs");
  await screen.findByText(
    "Only owners and admins of Northwind Labs can manage billing.",
  );
  expect(screen.getByText("pro")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Manage Billing" }),
  ).not.toBeInTheDocument();

  await pick(user, "Northwind Labs", "Personal");
  await screen.findByText("Manage your personal subscription.");
  expect(screen.getByText("Free plan")).toBeVisible();
});

it("drops a failed portal redirect when another tab switches the organization", async () => {
  server.organizations = [acme, { ...northwind, role: "owner" }];
  const { user } = await renderApp("/settings");
  server.override = (path) =>
    path === "/subscription/billing-portal"
      ? failure(500, undefined, "Stripe is down")
      : undefined;
  await user.click(
    await screen.findByRole("button", { name: "Manage Billing" }),
  );
  await screen.findByText("Stripe is down");

  server.activeId = northwind.id;
  returnToTab();
  await screen.findByText("Manage the subscription for Northwind Labs.");
  expect(screen.queryByText("Stripe is down")).not.toBeInTheDocument();
});

it("leaves for the login page when the user turns out to be signed out", async () => {
  const { router } = await renderApp();
  await findTrigger("Acme Inc");

  server.user = null;
  // The login page loads this
  server.override = (path) =>
    path.startsWith("/api/trpc/config")
      ? Response.json([{ result: { data: [] } }])
      : undefined;
  returnToTab();

  await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  expect(router.state.location.search).toEqual({ returnTo: "/members" });
});

it("does not show the next user the roster the previous one loaded", async () => {
  await renderApp();
  await screen.findByText("Priya Shah");

  // Another tab signs in as someone else, in the same organization
  server.user = sam;
  const release = hold("/organization/list-members");
  returnToTab();
  await screen.findByText("sam@example.com");
  expect(screen.getByText("Loading members...")).toBeVisible();
  expect(screen.queryByText("Priya Shah")).not.toBeInTheDocument();

  release();
  expect(await screen.findByText("Priya Shah")).toBeVisible();
});

// Another tab signs in as someone else, whose cookie all requests then carry.
// Until this tab reads the session again, it still shows the previous user.
it.each([503, 401])(
  "never caches the next user's organizations when the session fails with %i",
  async (status) => {
    server.activeId = null;
    server.organizations = [acme];
    const { user, queryClient } = await renderApp();
    await findTrigger("Personal");

    server.user = sam;
    server.organizations = [northwind];
    const session = Promise.withResolvers<Response>();
    server.override = (path) =>
      path === "/get-session" ? session.promise : undefined;
    returnToTab();
    // The list is answered first
    await waitFor(() =>
      expect(queryClient.isFetching({ queryKey: ["organization"] })).toBe(0),
    );
    session.resolve(failure(status));
    if (status === 401) await screen.findByText("Authentication Required");
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));

    // The first user signs in again, but the list does not load
    server.user = alex;
    server.organizations = [acme];
    server.override = (path) =>
      path === "/organization/list" ? failure(503) : undefined;
    if (status === 401) await user.click(screen.getByText("Try Again"));
    else returnToTab();
    await screen.findByText("alex@example.com");
    await user.click(await findTrigger("Personal"));
    expect(
      screen.getByRole("menuitemradio", { name: "Acme Inc" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("menuitemradio", { name: "Northwind Labs" }),
    ).not.toBeInTheDocument();
  },
);

it("does not show or act on the billing of the next user", async () => {
  server.activeId = null;
  const { user } = await renderApp("/settings");
  const upgrade = await screen.findByRole("button", { name: "Upgrade to Pro" });
  server.user = sam;

  await user.click(upgrade);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Another account is now signed in",
  );

  const release = hold("/get-session");
  returnToTab();
  await screen.findByText("Could not load billing.");
  release();
  await screen.findByText("sam@example.com");
  expect(await screen.findByText("Free plan")).toBeVisible();
});

it("does not open the billing portal of the next user", async () => {
  const { user } = await renderApp("/settings");
  const manage = await screen.findByRole("button", { name: "Manage Billing" });
  server.user = sam;
  await user.click(manage);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Another account is now signed in",
  );
});

it("does not show the next user's view of the members", async () => {
  await renderApp();
  await screen.findByText("Alex Kim");
  server.user = sam;
  const release = hold("/get-session");
  returnToTab();
  await screen.findByText(/^Could not load members: Another account/);
  expect(screen.queryByText("Sam Lee")).not.toBeInTheDocument();
  release();
  expect(await screen.findByText("Sam Lee")).toBeVisible();
});

it("does not switch or create an organization for the next user", async () => {
  const { user } = await renderApp();
  await findTrigger("Acme Inc");
  server.user = sam;
  // Who is signed in comes to light only after the refusal
  await pick(user, "Acme Inc", "Northwind Labs");
  await screen.findByText("sam@example.com");
  expect(server.activeId).toBe(acme.id);

  server.user = alex;
  await user.click(await findTrigger("Acme Inc"));
  await user.click(
    screen.getByRole("menuitem", { name: "Create organization" }),
  );
  await user.type(await screen.findByRole("textbox"), "Harbor{Enter}");
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(server.organizations).toEqual([northwind, acme]);
  expect(server.activeId).toBe(acme.id);
});

// The cache has the next user before React renders them
it.each([
  {
    action: "switch",
    path: "/organization/set-active",
    prepare: async (user: UserEvent) => {
      await user.click(await findTrigger("Acme Inc"));
      return screen.findByRole("menuitemradio", { name: "Northwind Labs" });
    },
  },
  {
    action: "creation",
    path: "/organization/create",
    prepare: async (user: UserEvent) => {
      await user.click(await findTrigger("Acme Inc"));
      await user.click(
        screen.getByRole("menuitem", { name: "Create organization" }),
      );
      await user.type(await screen.findByRole("textbox"), "Harbor");
      return screen.getByRole("button", { name: "Create organization" });
    },
  },
])("makes a $action for the user on the page", async ({ path, prepare }) => {
  const { user, queryClient } = await renderApp();
  const button = await prepare(user);

  server.user = sam;
  queryClient.setQueryData(["auth", "session"], {
    user: sam,
    session: { id: "ses_2", activeOrganizationId: acme.id },
  });
  expect(document.body).toHaveTextContent(alex.email);
  // Synchronous, unlike `user.click()`, which would let React render first
  fireEvent.click(button);

  await screen.findByText(sam.email);
  const request = fetchMock.mock.calls.find(([input]) =>
    String(input).endsWith(path),
  );
  expect(new Headers(request?.[1]?.headers).get("X-User-Id")).toBe(alex.id);
  expect(server.activeId).toBe(acme.id);
  expect(server.organizations).toEqual([northwind, acme]);
});

it("drops the roster of an organization the user was removed from, without retrying", async () => {
  await renderApp();
  await screen.findByText("Priya Shah");

  const requests = () =>
    fetchMock.mock.calls.filter(([input]) =>
      String(input).includes("/list-members"),
    ).length;
  const before = requests();
  server.organizations = [northwind];
  returnToTab();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /^You don’t have access to this organization/,
  );
  expect(screen.queryByText("Priya Shah")).not.toBeInTheDocument();
  expect(requests()).toBe(before + 1);
});

it("asks for the roster again when the user comes back to the page", async () => {
  const { user } = await renderApp();
  await screen.findByText("Priya Shah");
  await user.click(screen.getByRole("link", { name: "Settings" }));
  await screen.findByRole("heading", { name: "Settings" });

  server.organizations = [northwind];
  await user.click(screen.getByRole("link", { name: "Members" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /^You don’t have access to this organization/,
  );
  expect(screen.queryByText("Priya Shah")).not.toBeInTheDocument();
});

it("follows another tab's switch when visible again, but not a failed refetch", async () => {
  await renderApp();
  await findTrigger("Acme Inc");

  server.activeId = northwind.id;
  returnToTab();
  await findTrigger("Northwind Labs");

  const requests = () =>
    fetchMock.mock.calls.filter(([input]) =>
      String(input).includes("/get-session"),
    ).length;
  const before = requests();
  server.override = () => failure(503);
  returnToTab();
  // The first attempt and three retries
  await waitFor(() => expect(requests()).toBe(before + 4));
  await act(async () => {});
  await findTrigger("Northwind Labs");
  expect(screen.getByRole("heading", { name: "Members" })).toBeVisible();
});
