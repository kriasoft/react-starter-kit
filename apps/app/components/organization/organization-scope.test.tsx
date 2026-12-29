/** @file Whose data the pages show and change, by URL, tab, access and account. */

import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";

import {
  expectAnnouncement,
  acme,
  alex,
  northwind,
  sam,
  server,
  failure,
  fetchMock,
  renderApp,
  findSwitcher,
  hold,
  pickOrganization,
  requestsTo,
  rosterOf,
  harbor,
  settle,
  userIdHeadersTo,
  returnToTab,
} from "#components/test-app";

it("shows and changes the organization in the URL, whatever another tab does", async () => {
  server.organizations = [acme, { ...northwind, role: "owner" }];
  const { user } = await renderApp("/acme/settings/billing");
  await screen.findByRole("button", { name: "Manage billing" });

  // All tabs share these
  server.activeId = northwind.id;
  localStorage.setItem(`last-organization:${alex.id}`, northwind.id);
  returnToTab();
  await settle();
  await findSwitcher("Acme Inc");
  expect(screen.getByText("Subscription of Acme Inc.")).toBeVisible();
  server.override = (path) =>
    path === "/subscription/billing-portal"
      ? failure(500, undefined, "Stripe is down")
      : undefined;
  await user.click(screen.getByRole("button", { name: "Manage billing" }));
  await screen.findByText("Stripe is down");
  expect(requestsTo("/subscription/billing-portal")).toMatchObject([
    { referenceId: acme.id },
  ]);

  await user.click(screen.getByRole("link", { name: "Members" }));
  await user.type(
    await screen.findByRole("textbox", { name: "Email address" }),
    "jane@example.com{Enter}",
  );
  await screen.findByText(/^jane@example.com is invited/);
  expect(requestsTo("/organization/invite-member")).toMatchObject([
    { organizationId: acme.id },
  ]);

  // Nor on a page whose URL names none
  await user.click(screen.getByRole("link", { name: "Account" }));
  await screen.findByRole("heading", { name: "Account" });
  await findSwitcher("Acme Inc");
});

it("does not take a draft along to another organization", async () => {
  server.organizations = [acme, { ...northwind, role: "owner" }];
  const { user } = await renderApp("/northwind/settings/members");
  const findField = (name: string) => screen.findByRole("textbox", { name });
  // Loaded once, or the other page would drop the draft while it loads
  await findField("Email address");
  await user.click(screen.getByRole("link", { name: "General" }));
  await findField("Organization name");
  await pickOrganization(user, "Northwind Labs", "Acme Inc");
  await screen.findByText("Settings of Acme Inc.");

  await user.type(await findField("Organization name"), " draft");
  await user.type(await findField("Organization URL"), "-draft");
  await pickOrganization(user, "Acme Inc", "Northwind Labs");
  await screen.findByText("Settings of Northwind Labs.");
  expect(await findField("Organization name")).toHaveValue("Northwind Labs");
  expect(await findField("Organization URL")).toHaveValue("northwind");

  await user.click(screen.getByRole("link", { name: "Members" }));
  await user.type(await findField("Email address"), "jane@example.com");
  await pickOrganization(user, "Northwind Labs", "Acme Inc");
  await screen.findByText("People with access to Acme Inc.");
  expect(await findField("Email address")).toHaveValue("");
});

it("never sets an active organization", async () => {
  const { user } = await renderApp("/");
  await pickOrganization(user, "Acme Inc", "Northwind Labs");
  await findSwitcher("Northwind Labs");
  expect(requestsTo("/set-active")).toEqual([]);
});

it.each([
  { stored: northwind.id, opened: "/northwind" },
  { stored: "org_gone", opened: "/acme" },
  { stored: null, opened: "/acme" },
])("opens $opened at / when $stored was used last", async (test) => {
  if (test.stored) {
    localStorage.setItem(`last-organization:${alex.id}`, test.stored);
  }
  const { router } = await renderApp("/");
  await screen.findByRole("heading", { name: /^Welcome/ });
  expect(router.state.location.pathname).toBe(test.opened);
});

// A stored slug can break the rule, and a reserved one can be a page that leads to `/`
it.each(["login", "signup", "onboarding", "settings", "invite", "Acme_Inc"])(
  "opens an only organization at %s where its URL can be changed",
  async (slug) => {
    server.organizations = [{ ...acme, slug }];
    const { user, router } = await renderApp("/");
    const input = await screen.findByLabelText("Organization URL");
    expect(router.state.location.pathname).toBe(`/${slug}/settings/general`);
    expect(screen.getByText(/^This URL is not allowed/)).toBeVisible();
    await user.clear(input);
    await user.type(input, "acme{Enter}");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/acme/settings/general"),
    );
    await act(() => router.navigate({ to: "/" }));
    await screen.findByRole("heading", { name: /^Welcome/ });
    expect(router.state.location.pathname).toBe("/acme");
  },
);

it("tells a member whom to ask about a reserved URL", async () => {
  server.organizations = [acme, { ...northwind, slug: "login" }];
  const { user, router } = await renderApp("/acme");
  await pickOrganization(user, "Acme Inc", "Northwind Labs");
  expect(
    await screen.findByText(
      /^This URL is not allowed .* Ask an owner or admin/,
    ),
  ).toBeVisible();
  expect(router.state.location.pathname).toBe("/login/settings/general");
  await user.click(screen.getByRole("link", { name: "Members" }));
  await screen.findByRole("heading", { name: "Members" });
  // It would open the login page
  expect(screen.queryByRole("link", { name: "Back to app" })).toBeNull();
});

it("works without browser storage", async () => {
  const blocked = () => {
    throw new DOMException("Blocked", "SecurityError");
  };
  onTestFinished(() => void vi.restoreAllMocks());
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
  const { user, router } = await renderApp("/");
  await findSwitcher("Acme Inc");
  await pickOrganization(user, "Acme Inc", "Northwind Labs");
  await findSwitcher("Northwind Labs");
  expect(router.state.location.pathname).toBe("/northwind");
});

it.each(["/nobody", "/nobody/settings/billing", "/nobody/settings/typo"])(
  "says at %s that there is no such page, or no access",
  async (path) => {
    const { router, user } = await renderApp(path);
    await screen.findByRole("heading", { name: "Page not found" });
    // A link to an organization without access must not say that it exists. Only
    // the user's own list is asked, so the server cannot answer differently.
    const asked = fetchMock.mock.calls.map(([url]) => String(url));
    expect(
      asked.filter((url) => /\/organization\/(?!list$)|nobody/.test(url)),
    ).toEqual([]);
    expect(document.title).toBe(
      `Page not found – ${import.meta.env.VITE_APP_NAME}`,
    );
    expect(router.state.location.pathname).toBe(path);
    expect(screen.getAllByRole("main")).toHaveLength(1);
    await user.click(screen.getByRole("link", { name: "Go home" }));
    await findSwitcher("Acme Inc");
    expect(router.state.location.pathname).toBe("/acme");
    await waitFor(() => expect(document.title).toMatch(/^Dashboard/));
  },
);

it("opens an organization that another tab has just joined", async () => {
  const { router } = await renderApp("/acme");
  await findSwitcher("Acme Inc");
  server.organizations = [acme, northwind, harbor];
  server.members[harbor.id] = rosterOf(harbor);
  await act(() =>
    router.navigate({
      to: "/$organizationSlug/settings/members",
      params: { organizationSlug: "harbor" },
    }),
  );
  expect(await screen.findByText("Mia Wolf")).toBeVisible();
});

it("names the organization in the title, through a switch, a rename and equal names", async () => {
  const title = (page: string) =>
    waitFor(() =>
      expect(document.title).toBe(`${page} – ${import.meta.env.VITE_APP_NAME}`),
    );
  const { user } = await renderApp("/acme/settings/members");
  await title("Members – Acme Inc");
  await pickOrganization(user, "Acme Inc", "Northwind Labs");
  await title("Members – Northwind Labs");

  // Somebody else renames it, and changes its URL
  server.organizations = [acme, { ...northwind, name: "Globex", slug: "gx" }];
  returnToTab();
  await title("Members – Globex");
  server.organizations = [acme, { ...northwind, name: "acme inc", slug: "gx" }];
  returnToTab();
  await title(`Members – acme inc (gx)`);
  // The switch alone was announced, once
  await expectAnnouncement("Switched to Northwind Labs");
});

it("follows a new slug, and keeps the page", async () => {
  const { router } = await renderApp("/acme/settings/members?tab=1#people");
  await screen.findByText("Priya Shah");
  server.organizations = [northwind, { ...acme, slug: "acme-labs" }];
  returnToTab();
  await waitFor(() =>
    expect(router.state.location.href).toBe(
      "/acme-labs/settings/members?tab=1#people",
    ),
  );
  expect(screen.getByText("Priya Shah")).toBeVisible();
});

it.each([
  { elsewhere: "/settings/account", heading: "Account" },
  { elsewhere: "/missing/settings/members", heading: "Page not found" },
])(
  "does not follow a new slug that came while $elsewhere was open",
  async ({ elsewhere, heading }) => {
    const { router } = await renderApp(elsewhere);
    await screen.findByRole("heading", { name: heading });
    await act(() =>
      router.navigate({
        to: "/$organizationSlug/settings/members",
        params: { organizationSlug: "acme" },
      }),
    );
    await screen.findByText("Priya Shah");
    act(() => router.history.back());
    await screen.findByRole("heading", { name: heading });
    server.organizations = [northwind, { ...acme, slug: "acme-labs" }];
    returnToTab();
    await settle();
    // As for anyone who opens an old link
    act(() => router.history.forward());
    await waitFor(() =>
      expect(router.state.resolvedLocation?.pathname).toBe(
        "/acme/settings/members",
      ),
    );
    await settle();
    await screen.findByRole("heading", { name: "Page not found" });
    expect(router.state.location.pathname).toBe("/acme/settings/members");
  },
);

it("stays at its URL when another organization of the user takes the slug over", async () => {
  const { router } = await renderApp("/acme/settings/members");
  await screen.findByText("Priya Shah");
  server.organizations = [
    { ...northwind, slug: "acme" },
    { ...acme, slug: "acme-labs" },
  ];
  returnToTab();
  expect(await screen.findByText("Dana Ortiz")).toBeVisible();
  await settle();
  expect(router.state.location.pathname).toBe("/acme/settings/members");
  expect(screen.queryByText("Priya Shah")).toBeNull();
});

it("takes the billing page down when the user returns without access", async () => {
  await renderApp("/acme/settings/billing");
  await screen.findByRole("button", { name: "Manage billing" });
  server.organizations = [northwind];
  const release = hold("/organization/list");
  returnToTab();
  // The refusal is enough
  await screen.findByText(/^You don’t have access to this organization/);
  expect(screen.queryByRole("button", { name: "Manage billing" })).toBeNull();
  release();
  await screen.findByRole("heading", { name: "Page not found" });
  expect(screen.queryByText(/Acme/)).not.toBeInTheDocument();
  // The switcher falls back to it, but the page did not open it
  expect(screen.queryByText(/^Switched to/)).not.toBeInTheDocument();
});

it("updates the member count and the plan on a switch", async () => {
  server.organizations = [
    acme,
    { ...northwind, subscription: { status: "unpaid" } },
  ];
  // Without a colleague, so that the counts differ
  server.members[northwind.id] = server.members[northwind.id].slice(0, 1);
  const { user } = await renderApp("/");
  const findCard = async (description: string) =>
    (await screen.findByText(description)).closest("a");
  expect(await findCard("Subscription: Active")).toHaveTextContent("Starter");
  expect(await findCard("People in Acme Inc")).toHaveTextContent("2");

  await pickOrganization(user, "Acme Inc", "Northwind Labs");
  // What it is entitled to, not the plan it has not paid for
  expect(await findCard("Subscription: Unpaid")).toHaveTextContent("Free");
  const members = await findCard("People in Northwind Labs");
  await waitFor(() => expect(members).toHaveTextContent("1"));
});

it("says whose subscription the billing page shows", async () => {
  const { user } = await renderApp("/acme/settings/billing");
  expect(await screen.findByText(/^Starter plan/)).toBeVisible();
  expect(screen.getByText("Subscription of Acme Inc.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Manage billing" })).toBeVisible();

  const release = hold("/api/trpc/billing.subscription");
  await pickOrganization(user, "Acme Inc", "Northwind Labs");
  await findSwitcher("Northwind Labs");
  expect(
    screen.queryByRole("button", { name: "Manage billing" }),
  ).not.toBeInTheDocument();
  release();
  await screen.findByText("Only owners and admins can manage billing.");
  expect(screen.getByText("Subscription of Northwind Labs.")).toBeVisible();
  expect(screen.getByText(/^Pro plan/)).toBeVisible();
});

it("leaves for the login page when the user turns out to be signed out", async () => {
  const { router } = await renderApp();
  await findSwitcher("Acme Inc");

  server.user = null;
  // The login page loads this
  server.override = (path) =>
    path.startsWith("/api/trpc/config")
      ? Response.json([{ result: { data: [] } }])
      : undefined;
  returnToTab();

  await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  expect(router.state.location.search).toEqual({
    returnTo: "/acme/settings/members",
  });
});

it("does not show the next user the roster the previous one loaded", async () => {
  await renderApp();
  await screen.findByText("Priya Shah");

  // Another tab signs in as someone else, in the same organization
  server.members[acme.id].push({
    id: "mem_sam",
    userId: sam.id,
    name: sam.name,
    email: sam.email,
    role: "member",
  });
  server.user = sam;
  const release = hold("/organization/list-members");
  returnToTab();
  await screen.findByText("sam@example.com");
  expect(screen.queryByText("Priya Shah")).not.toBeInTheDocument();
  // Once the next user's organizations have loaded
  expect(await screen.findByText("Loading members...")).toBeVisible();
  expect(screen.queryByText("Priya Shah")).not.toBeInTheDocument();

  release();
  expect(await screen.findByText("Priya Shah")).toBeVisible();
});

// Another tab signs in as someone else, whose cookie all requests then carry.
// Until this tab reads the session again, it still shows the previous user.
it.each([503, 401])(
  "never caches the next user's organizations when the session fails with %i",
  async (status) => {
    server.organizations = [acme];
    const { user, queryClient } = await renderApp();
    await findSwitcher("Acme Inc");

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
    if (status === 401) await screen.findByText("Authentication required");
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));

    // The first user signs in again, but the list does not load
    server.user = alex;
    server.organizations = [acme];
    server.override = (path) =>
      path === "/organization/list" ? failure(503) : undefined;
    if (status === 401) await user.click(screen.getByText("Try again"));
    else returnToTab();
    // The stale roster and the account menu both show the email
    await screen.findAllByText("alex@example.com");
    await user.click(await findSwitcher("Acme Inc"));
    expect(
      screen.getByRole("menuitemradio", { name: "Acme Inc" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("menuitemradio", { name: "Northwind Labs" }),
    ).not.toBeInTheDocument();
  },
);

it("does not show or act on the billing of the next user", async () => {
  server.organizations = [{ ...acme, plan: undefined }];
  const { user } = await renderApp("/acme/settings/billing");
  const upgrade = await screen.findByRole("button", { name: "Upgrade to Pro" });
  server.user = sam;

  await user.click(upgrade);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /^Another account is now signed in/,
  );

  const release = hold("/get-session");
  returnToTab();
  expect(await screen.findByText("Could not load billing.")).toHaveAttribute(
    "role",
    "alert",
  );
  release();
  await screen.findByText("sam@example.com");
  expect(await screen.findByText("Free plan")).toBeVisible();
});

it("does not open the billing portal of the next user", async () => {
  const { user } = await renderApp("/acme/settings/billing");
  const manage = await screen.findByRole("button", { name: "Manage billing" });
  server.user = sam;
  await user.click(manage);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /^Another account is now signed in/,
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

it("does not create an organization for the next user", async () => {
  const { user } = await renderApp();
  await user.click(await findSwitcher("Acme Inc"));
  await user.click(
    screen.getByRole("menuitem", { name: "Create organization" }),
  );
  server.user = sam;
  // Who is signed in comes to light only after the refusal
  await user.type(
    await screen.findByRole("textbox", { name: "Organization name" }),
    "Harbor{Enter}",
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(server.organizations).toEqual([northwind, acme]);
});

it("makes a creation for the user on the page", async () => {
  const { user, queryClient } = await renderApp();
  await user.click(await findSwitcher("Acme Inc"));
  await user.click(
    screen.getByRole("menuitem", { name: "Create organization" }),
  );
  await user.type(
    await screen.findByRole("textbox", { name: "Organization name" }),
    "Harbor",
  );
  const button = screen.getByRole("button", { name: "Create organization" });

  // The cache has the next user before React renders them
  server.user = sam;
  queryClient.setQueryData(["auth", "session"], {
    user: sam,
    session: { id: "ses_2", activeOrganizationId: acme.id },
  });
  expect(document.body).toHaveTextContent(alex.email);
  // Synchronous, unlike `user.click()`, which would let React render first
  fireEvent.click(button);

  await screen.findByText(sam.email);
  expect(userIdHeadersTo("/organization/create")).toEqual([alex.id]);
  expect(server.organizations).toEqual([northwind, acme]);
});

it("drops the roster of an organization the user was removed from, without retrying", async () => {
  await renderApp();
  await screen.findByText("Priya Shah");
  // The roster is refused before the list says why
  server.members[acme.id] = [];
  const before = requestsTo("/list-members").length;
  returnToTab();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /^You don’t have access to this organization/,
  );
  expect(screen.queryByText("Priya Shah")).not.toBeInTheDocument();
  expect(requestsTo("/list-members")).toHaveLength(before + 1);
});

it("keeps the roster hidden when a later refresh fails, until access is back", async () => {
  const { queryClient } = await renderApp();
  await screen.findByText("Priya Shah");
  const roster = server.members[acme.id];
  server.members[acme.id] = [];
  returnToTab();
  await screen.findByText(/^You don’t have access to this organization/);

  server.override = (path) =>
    path === "/organization/list-members" ? failure(500) : undefined;
  const before = requestsTo("/list-members").length;
  returnToTab();
  // The first attempt and three retries
  await waitFor(() =>
    expect(requestsTo("/list-members")).toHaveLength(before + 4),
  );
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  expect(
    screen.getByText(/^You don’t have access to this organization/),
  ).toBeVisible();
  expect(screen.queryByText("Priya Shah")).not.toBeInTheDocument();

  server.override = undefined;
  server.members[acme.id] = roster;
  returnToTab();
  expect(await screen.findByText("Priya Shah")).toBeVisible();
});

it("does not take a firewall's refusal for lost access", async () => {
  await renderApp();
  await screen.findByText("Priya Shah");
  server.override = (path) =>
    path === "/organization/list-members"
      ? failure(403, undefined, "Blocked")
      : undefined;
  returnToTab();
  await screen.findByText("Could not load members: Blocked");
  expect(screen.getByText("Priya Shah")).toBeVisible();
});

it("shows no member count on the dashboard without access", async () => {
  server.members[acme.id] = [];
  await renderApp("/acme");
  expect(
    (await screen.findByText("Could not load members")).closest("a"),
  ).toHaveTextContent("Unavailable");
});

it("asks for the roster again when the user comes back to the page", async () => {
  const { user } = await renderApp();
  await screen.findByText("Priya Shah");
  await user.click(screen.getByRole("link", { name: "Account" }));
  await screen.findByRole("heading", { name: "Account" });

  server.members[acme.id] = [];
  await user.click(screen.getByRole("link", { name: "Members" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /^You don’t have access to this organization/,
  );
  expect(screen.queryByText("Priya Shah")).not.toBeInTheDocument();
});
