import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";

import {
  acme,
  northwind,
  alex,
  sam,
  server,
  failure,
  renderApp,
  findSwitcher,
  expectAnnouncement,
  goOffline,
  goOnline,
  hold,
  requestsTo,
  returnToTab,
  settle,
  fetchMock,
  type Organization,
} from "#components/test-app";

it("creates a workspace from the menu and focuses the switcher", async () => {
  const { user, router } = await renderApp();
  await user.click(await findSwitcher("Acme Inc"));
  await user.click(screen.getByRole("menuitem", { name: "Create workspace" }));

  const dialog = await screen.findByRole("dialog");
  const input = within(dialog).getByRole("textbox", {
    name: "Workspace name",
  });
  await waitFor(() => expect(input).toHaveFocus());
  const submit = within(dialog).getByRole("button", {
    name: "Create workspace",
  });

  await user.type(input, "acme inc");
  expect(dialog).toHaveTextContent(
    "You already have a workspace with this name.",
  );
  await user.clear(input);
  await user.type(input, " Harbor Studio ");
  expect(dialog).not.toHaveTextContent("You already have");

  const release = hold("/organization/create");
  await user.click(submit);
  expect(input).toBeDisabled();
  expect(submit).toHaveTextContent("Creating...");
  // Every control is disabled, and from <body> Tab would leave the dialog
  expect(dialog).toHaveFocus();
  await user.tab();
  expect(dialog).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(dialog).toBeInTheDocument();

  release();
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(await findSwitcher("Harbor Studio")).toHaveFocus();
  await expectAnnouncement("Switched to Harbor Studio");
  await screen.findByRole("heading", { name: /^Welcome/ });
  expect(router.state.location.pathname).toBe("/harbor-studio");
});

it("returns focus to the switcher on cancel and on success", async () => {
  const { user } = await renderApp();
  const trigger = await findSwitcher("Acme Inc");
  const open = async () => {
    await user.click(trigger);
    await user.click(
      screen.getByRole("menuitem", { name: "Create workspace" }),
    );
  };

  await open();
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(trigger).toHaveFocus());

  await open();
  await screen.findByRole("dialog");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());

  await open();
  await user.type(
    await screen.findByRole("textbox", { name: "Workspace name" }),
    "Harbor Studio{Enter}",
  );
  expect(await findSwitcher("Harbor Studio")).toHaveFocus();
});

it("only lets the user close the dialog at the workspace limit", async () => {
  server.organizations = Array.from({ length: 5 }, (_, index) => ({
    id: `org_${index}`,
    name: `Workspace ${index}`,
    slug: `organization-${index}`,
    role: "owner",
  }));
  const { user } = await renderApp("/organization-0");
  await user.click(await findSwitcher("Workspace 0"));
  await user.click(screen.getByRole("menuitem", { name: "Create workspace" }));
  const input = await screen.findByRole("textbox", {
    name: "Workspace name",
  });
  await user.type(input, "Harbor Studio{Enter}");

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "You belong to too many workspaces to create another one.",
  );
  expect(input).toBeDisabled();
  expect(
    screen.queryByRole("button", { name: "Create workspace" }),
  ).not.toBeInTheDocument();
  const close = screen.getByRole("button", { name: "Close" });
  expect(close).toHaveFocus();

  // A fresh attempt starts clean
  await user.click(close);
  expect(await findSwitcher("Workspace 0")).toHaveFocus();
  await user.click(await findSwitcher("Workspace 0"));
  await user.click(screen.getByRole("menuitem", { name: "Create workspace" }));
  expect(
    await screen.findByRole("textbox", { name: "Workspace name" }),
  ).toHaveValue("");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("keeps the name for another try when creating fails", async () => {
  const { user } = await renderApp();
  await user.click(await findSwitcher("Acme Inc"));
  await user.click(screen.getByRole("menuitem", { name: "Create workspace" }));
  server.override = (path) =>
    path === "/organization/create" ? failure(500) : undefined;
  const input = await screen.findByRole("textbox", {
    name: "Workspace name",
  });
  await user.type(input, "Harbor Studio{Enter}");

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Something went wrong. Please try again.",
  );
  expect(input).toHaveAccessibleDescription(/Something went wrong/);
  expect(input).toHaveValue("Harbor Studio");
  expect(input).toHaveFocus();

  server.override = undefined;
  await user.keyboard("{Enter}");
  await findSwitcher("Harbor Studio");
});

/** Submits the create dialog, opened from the menu. */
async function submitCreateDialog(
  user: ReturnType<typeof userEvent.setup>,
  current: string,
  name: string,
) {
  await user.click(await findSwitcher(current));
  await user.click(screen.getByRole("menuitem", { name: "Create workspace" }));
  await user.type(
    await screen.findByRole("textbox", { name: "Workspace name" }),
    `${name}{Enter}`,
  );
}

const countNamed = (name: string) =>
  server.organizations.filter((o) => o.name === name).length;

it.each(["hook", "response"] as const)(
  "completes a creation that reports a failure but worked: %s",
  async (step) => {
    const { user } = await renderApp();
    server.createFailsAt = step;
    await submitCreateDialog(user, "Acme Inc", "Harbor Studio");

    expect(await findSwitcher("Harbor Studio")).toHaveFocus();
    await expectAnnouncement("Switched to Harbor Studio");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(countNamed("Harbor Studio")).toBe(1);
  },
);

it.each([
  { limit: "below the limit", others: [northwind, acme] },
  {
    limit: "at the limit",
    others: [
      northwind,
      acme,
      ...["a", "b"].map((id) => ({ id, name: id, slug: id, role: "owner" })),
    ],
  },
])(
  "does not duplicate an organization it could not look up: $limit",
  async ({ others }) => {
    server.organizations = others;
    const { user } = await renderApp();
    server.createFailsAt = "response";
    server.override = (path) =>
      path === "/organization/list" ? failure(500) : undefined;
    await submitCreateDialog(user, "Acme Inc", "Harbor Studio");
    // The failure of the creation, not of the lookup
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Network error. Please check your connection and try again.",
    );

    // A refetch finds the created organization
    server.override = undefined;
    returnToTab();
    await screen.findByText("You already have a workspace with this name.");

    await user.click(screen.getByRole("textbox", { name: "Workspace name" }));
    await user.keyboard("{Enter}");
    expect(await findSwitcher("Harbor Studio")).toHaveFocus();
    expect(countNamed("Harbor Studio")).toBe(1);
    await user.click(await findSwitcher("Harbor Studio"));
    expect(
      screen.getAllByRole("menuitemradio", { name: "Harbor Studio" }),
    ).toHaveLength(1);
  },
);

it("is not stuck with an organization that got no owner", async () => {
  const { user } = await renderApp();
  server.createFailsAt = "membership";
  await submitCreateDialog(user, "Acme Inc", "Harbor Studio");
  await screen.findByText("Something went wrong. Please try again.");

  // The slug is taken. While the lookup fails, that can be by the user
  server.createFailsAt = undefined;
  server.override = (path) =>
    path === "/organization/list" ? failure(429) : undefined;
  await user.keyboard("{Enter}");
  await screen.findByText("Too many attempts. Please try again later.");
  server.override = undefined;
  await user.keyboard("{Enter}");
  await screen.findByText(/^“harbor-studio” is already taken/);

  const slug = screen.getByRole("textbox", { name: "Workspace URL" });
  expect(slug).toHaveFocus();
  await user.type(slug, "-2{Enter}");
  await findSwitcher("Harbor Studio");
  expect(countNamed("Harbor Studio")).toBe(1);
});

it("suggests a URL from the name until the user edits it", async () => {
  const { user, router } = await renderApp();
  await user.click(await findSwitcher("Acme Inc"));
  await user.click(screen.getByRole("menuitem", { name: "Create workspace" }));
  const name = await screen.findByRole("textbox", {
    name: "Workspace name",
  });
  const slug = screen.getByRole("textbox", { name: "Workspace URL" });
  await user.type(name, "Zoë’s Café");
  expect(slug).toHaveValue("zoes-cafe");
  await user.clear(slug);
  await user.type(slug, "Zoe Berlin");
  expect(slug).toHaveValue("zoe-berlin");
  await user.type(name, " 2{Enter}");
  await findSwitcher("Zoë’s Café 2");
  expect(router.state.location.pathname).toBe("/zoe-berlin");
});

it("does not take an organization the user already had for the new one", async () => {
  const { user, router } = await renderApp();
  await user.click(await findSwitcher("Acme Inc"));
  await user.click(screen.getByRole("menuitem", { name: "Create workspace" }));
  await user.type(
    await screen.findByRole("textbox", { name: "Workspace name" }),
    "Northwind{Enter}",
  );
  const slug = screen.getByRole("textbox", { name: "Workspace URL" });
  await waitFor(() =>
    expect(slug).toHaveAccessibleDescription(
      /“northwind” is already taken. Try adding a word/,
    ),
  );
  expect(slug).toBeInvalid();
  expect(router.state.location.pathname).toBe("/acme/settings/members");
  // The message is about the refused value only
  await user.type(slug, "-berlin");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("does not take an organization it created before for a new one", async () => {
  const { user, router } = await renderApp();
  await submitCreateDialog(user, "Acme Inc", "Harbor");
  await findSwitcher("Harbor");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await act(() => router.navigate({ to: "/settings/account" }));
  await submitCreateDialog(user, "Harbor", "Harbor");
  expect(await screen.findByText(/is already taken/)).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/settings/account");
});

it.each([
  ["a refusal", failure(400, "ORGANIZATION_ALREADY_EXISTS")],
  ["a failure", failure(500)],
])(
  "does not take one joined after %s in an earlier dialog for the new one",
  async (_, answer) => {
    const { user, router } = await renderApp();
    server.override = (path) =>
      path === "/organization/create" ? answer : undefined;
    await submitCreateDialog(user, "Acme Inc", "Harbor");
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    server.override = undefined;
    server.organizations = [
      ...server.organizations,
      { id: "org_harbor", name: "Harbor", slug: "harbor", role: "member" },
    ];
    returnToTab();
    await settle();
    await submitCreateDialog(user, "Acme Inc", "Harbor");
    expect(await screen.findByText(/is already taken/)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/acme/settings/members");
  },
);

it("opens the new workspace when another one had its URL before", async () => {
  const { user, router } = await renderApp();
  // Another admin renames it, and this tab still has the old slug
  server.organizations = server.organizations.map((organization) =>
    organization.id === northwind.id
      ? { ...organization, slug: "northwind-old" }
      : organization,
  );
  const release = hold("/organization/list");
  await submitCreateDialog(user, "Acme Inc", "Northwind");

  expect(await findSwitcher("Northwind")).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/northwind");
  release();
});

it("does not take an organization joined in another tab for the new one", async () => {
  const { user } = await renderApp();
  await user.click(await findSwitcher("Acme Inc"));
  await user.click(
    await screen.findByRole("menuitem", { name: "Create workspace" }),
  );
  server.organizations = [
    ...server.organizations,
    { id: "org_harbor", name: "Harbor", slug: "harbor", role: "member" },
  ];
  await returnToTab();
  await settle();
  await user.type(screen.getByLabelText("Workspace name"), "Harbor{Enter}");
  expect(await screen.findByText(/is already taken/)).toBeInTheDocument();
});

it("does not take one joined after a refused URL for the new one", async () => {
  const { user, router } = await renderApp();
  await submitCreateDialog(user, "Acme Inc", "Northwind");
  await screen.findByText(/is already taken/);
  server.organizations = [
    ...server.organizations,
    { id: "org_harbor", name: "Harbor", slug: "harbor", role: "member" },
  ];
  returnToTab();
  await settle();
  const slug = screen.getByLabelText("Workspace URL");
  await user.clear(slug);
  await user.type(slug, "harbor{Enter}");
  await screen.findByText(/“harbor” is already taken/);
  expect(router.state.location.pathname).toBe("/acme/settings/members");
});

it("keeps a refused URL, and the focus, while the user edits the name", async () => {
  server.ownerlessSlugs = ["harbor"];
  const { user } = await renderApp();
  await submitCreateDialog(user, "Acme Inc", "Harbor");
  await screen.findByText(/is already taken/);
  const nameInput = screen.getByLabelText("Workspace name");
  await user.clear(nameInput);
  await user.type(nameInput, "Harbor Two");
  expect(nameInput).toHaveValue("Harbor Two");
  expect(screen.getByLabelText("Workspace URL")).toHaveValue("harbor");
  expect(nameInput).toHaveFocus();
});

it("says at the field why the API refuses a URL", async () => {
  const { user } = await renderApp();
  const answer = Promise.withResolvers<Response>();
  server.override = (path) =>
    path === "/organization/create" ? answer.promise : undefined;
  await submitCreateDialog(user, "Acme Inc", "Harbor Studio");
  // Which has the focus while its controls are disabled
  await waitFor(() => expect(screen.getByRole("dialog")).toHaveFocus());
  answer.resolve(
    failure(400, "RESERVED_ORGANIZATION_SLUG", "“login” is reserved."),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This URL is reserved. Choose another.",
  );
  expect(screen.getByRole("textbox", { name: "Workspace URL" })).toHaveFocus();
});

it("asks for a URL when the name suggests none", async () => {
  const { user, router } = await renderApp();
  await submitCreateDialog(user, "Acme Inc", "東京");
  const slug = screen.getByRole("textbox", { name: "Workspace URL" });
  expect(slug).toHaveValue("");
  // The button stays enabled, so that the browser says what is missing
  expect(slug).toBeInvalid();
  expect(requestsTo("/organization/create")).toEqual([]);
  await user.type(slug, "tokyo{Enter}");
  await findSwitcher("東京");
  expect(router.state.location.pathname).toBe("/tokyo");
});

it("does not duplicate a workspace when the user tries another name in between", async () => {
  const { user } = await renderApp();
  server.createFailsAt = "hook";
  server.override = (path) =>
    path === "/organization/list" ? failure(500) : undefined;
  await submitCreateDialog(user, "Acme Inc", "Harbor Studio");
  await screen.findByRole("alert");

  const input = screen.getByRole("textbox", { name: "Workspace name" });
  server.override = () => Promise.reject(new TypeError("Failed to fetch"));
  await user.clear(input);
  await user.type(input, "Port Studio{Enter}");
  await screen.findByText(/^Network error/);

  server.createFailsAt = undefined;
  server.override = undefined;
  await user.clear(input);
  await user.type(input, "Harbor Studio{Enter}");
  await findSwitcher("Harbor Studio");
  expect(countNamed("Harbor Studio")).toBe(1);
});

it("lets the user leave the dialog after a creation submitted offline", async () => {
  const { user } = await renderApp();
  await findSwitcher("Acme Inc");
  goOffline();
  await submitCreateDialog(user, "Acme Inc", "Harbor Studio");

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Network error. Please check your connection and try again.",
  );
  await user.keyboard("{Escape}");
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );

  goOnline();
  await settle();
  expect(countNamed("Harbor Studio")).toBe(0);
});

it("adds a new organization to the list of the user who created it", async () => {
  const { queryClient, user } = await renderApp();
  await findSwitcher("Acme Inc");
  const gate = Promise.withResolvers<Response>();
  server.override = (path) =>
    path === "/organization/create" ? gate.promise : undefined;
  await submitCreateDialog(user, "Acme Inc", "Harbor Studio");

  // Another tab signs in as someone else
  server.user = sam;
  returnToTab();
  await screen.findByText("sam@example.com");
  fetchMock.mockClear();
  gate.resolve(
    Response.json({ id: "org_new", name: "Harbor Studio", slug: "h" }),
  );

  const names = (userId: string) =>
    queryClient
      .getQueryData<Organization[]>(["organization", "list", userId])
      ?.map((o) => o.name);
  await waitFor(() => expect(names(alex.id)).toContain("Harbor Studio"));
  expect(names(sam.id)).toEqual(["Northwind Labs", "Acme Inc"]);
  // Nor is that user's session asked for again
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  expect(
    fetchMock.mock.calls.filter(([input]) =>
      String(input).endsWith("/get-session"),
    ),
  ).toEqual([]);
});

it("submits neither a blank name nor a second time", async () => {
  const { user } = await renderApp();
  const countCreateRequests = () =>
    fetchMock.mock.calls.filter(([input]) =>
      String(input).endsWith("/organization/create"),
    ).length;
  await submitCreateDialog(user, "Acme Inc", "   ");
  const input = screen.getByRole("textbox", { name: "Workspace name" });
  const form = input.closest("form")!;
  const slug = screen.getByRole("textbox", { name: "Workspace URL" });
  await user.type(slug, "harbor-studio"); // Or an empty one would stop it
  fireEvent.submit(form);
  await settle();
  expect(countCreateRequests()).toBe(0);
  // Every ID exists, also without an error
  for (const id of input.getAttribute("aria-describedby")!.split(" ")) {
    expect(document.getElementById(id)).not.toBeNull();
  }

  const release = hold("/organization/create");
  await user.type(input, "Harbor Studio{Enter}");
  fireEvent.submit(form);
  await settle();
  expect(countCreateRequests()).toBe(1);
  release();
  await findSwitcher("Harbor Studio");
});

it("names a new workspace when the list cannot be refetched", async () => {
  const { user } = await renderApp();
  await findSwitcher("Acme Inc");
  server.override = (path) =>
    path === "/organization/list" ? failure(500) : undefined;
  await submitCreateDialog(user, "Acme Inc", "Harbor Studio");

  await findSwitcher("Harbor Studio");
});

it("keeps a new organization when an older list arrives after it", async () => {
  const { user } = await renderApp();
  await findSwitcher("Acme Inc");
  const before = server.organizations;
  const gate = Promise.withResolvers<Response>();
  server.override = (path) =>
    path === "/organization/list" ? gate.promise : undefined;
  returnToTab();
  await submitCreateDialog(user, "Acme Inc", "Harbor Studio");
  await findSwitcher("Harbor Studio");

  gate.resolve(Response.json(before));
  await settle();
  await findSwitcher("Harbor Studio");
});
