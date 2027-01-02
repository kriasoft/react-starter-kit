/** @file Changing and removing members, and leaving, on the Members page. */

import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  acme,
  alex,
  failure,
  findSwitcher,
  fetchMock,
  hold,
  northwind,
  pickWorkspace,
  renderApp,
  requestsTo,
  userIdHeadersTo,
  returnToTab,
  rosterOf,
  type FakeMember,
  server,
  settle,
  startOpeningMembers,
} from "#components/test-app";

const rowsOf = (name: string) =>
  screen
    .queryAllByText(new RegExp(`^${name}`))
    .map((element) => element.closest("li"))
    .filter((item) => item !== null);

/** The team row whose name starts with `name`. The sidebar also shows names. */
async function rowOf(name: string): Promise<HTMLElement> {
  await screen.findByRole("list");
  const [row] = rowsOf(name);
  if (!row) throw new Error(`No row for ${name}`);
  return row;
}

/** Sets a member's role in Acme. */
function setRole(userId: string, role: string) {
  const member = server.members[acme.id].find((m) => m.userId === userId);
  if (!member) throw new Error(`No member ${userId}`);
  member.role = role;
}

const addMember = (member: FakeMember) => server.members[acme.id].push(member);

type User = Awaited<ReturnType<typeof renderApp>>["user"];

/** Opens a role picker and picks the option with this label. */
async function chooseRole(user: User, picker: HTMLElement, label: string) {
  await user.click(picker);
  await user.click(await screen.findByRole("option", { name: label }));
}

/** The labels a role picker offers, read from its open list. */
async function roleOptions(user: User, picker: HTMLElement) {
  await user.click(picker);
  const labels = (await screen.findAllByRole("option")).map(
    (option) => option.textContent,
  );
  await user.keyboard("{Escape}");
  return labels;
}

/** Answers the open confirmation. */
async function confirm(user: User, label: string) {
  const dialog = await screen.findByRole("dialog");
  await user.click(within(dialog).getByRole("button", { name: label }));
}

const olga: FakeMember = {
  id: "mem_olga",
  userId: "usr_olga",
  name: "Olga Owner",
  email: "olga@example.com",
  role: "owner",
};

describe("changing a role", () => {
  it("lets an owner make a member an admin", async () => {
    const { user } = await renderApp();
    const select = await screen.findByRole("combobox", {
      name: /^Role of Priya Shah/,
    });
    expect(await roleOptions(user, select)).toEqual([
      "Owner",
      "Admin",
      "Member",
    ]);

    await chooseRole(user, select, "Admin");

    expect(requestsTo("/update-member-role")).toMatchObject([
      {
        memberId: `mem_${acme.slug}_2`,
        role: "admin",
        organizationId: acme.id,
      },
    ]);
    expect(userIdHeadersTo("/update-member-role")).toEqual([alex.id]);
    await waitFor(() => expect(select).toHaveTextContent("Admin"));
    expect(
      await screen.findByText(
        "The role of Priya Shah (colleague@acme.example.com) is now Admin.",
      ),
    ).toBeInTheDocument();
  });

  it("shows the new role while it is saved, and drops the error of an earlier try", async () => {
    const { user } = await renderApp();
    const select = await screen.findByRole("combobox", {
      name: /^Role of Priya Shah/,
    });
    server.override = (path) =>
      path === "/organization/update-member-role" ? failure(500) : undefined;
    await chooseRole(user, select, "Admin");
    expect(
      await screen.findByText("Something went wrong. Please try again."),
    ).toBeVisible();
    expect(select).toHaveTextContent("Member");

    server.override = undefined;
    const release = hold("/organization/update-member-role");
    await chooseRole(user, select, "Admin");

    expect(select).toHaveTextContent("Admin");
    expect(
      screen.queryByText("Something went wrong. Please try again."),
    ).not.toBeInTheDocument();
    release();
  });

  it("asks before making someone an owner", async () => {
    const { user } = await renderApp();
    const select = await screen.findByRole("combobox", {
      name: /^Role of Priya Shah/,
    });

    await chooseRole(user, select, "Owner");
    await confirm(user, "Cancel");

    expect(requestsTo("/update-member-role")).toEqual([]);
    expect(select).toHaveTextContent("Member");
    await waitFor(() => expect(select).toHaveFocus());

    await chooseRole(user, select, "Owner");
    expect(
      within(await screen.findByRole("dialog")).getByRole("heading", {
        name: "Make Priya Shah an owner?",
      }),
    ).toBeVisible();
    await confirm(user, "Make owner");

    expect(requestsTo("/update-member-role")).toMatchObject([
      { role: "owner" },
    ]);
  });

  it("does not let an admin make someone an owner, or touch an owner", async () => {
    addMember(olga);
    setRole(alex.id, "admin");
    server.organizations = [{ ...acme, role: "admin" }, northwind];
    const { user } = await renderApp();

    const select = await screen.findByRole("combobox", {
      name: /^Role of Priya Shah/,
    });
    expect(await roleOptions(user, select)).toEqual(["Admin", "Member"]);
    const owner = await rowOf("Olga Owner");
    expect(within(owner).queryByRole("combobox")).not.toBeInTheDocument();
    expect(
      within(owner).queryByRole("button", { name: /^Remove/ }),
    ).not.toBeInTheDocument();
  });

  it("gives a member no controls over others", async () => {
    await renderApp("/northwind/settings/members");
    await screen.findByText(/^Dana Ortiz/);

    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Remove/ }),
    ).not.toBeInTheDocument();
  });
});

describe("removing a member", () => {
  it("removes a member and drops their row", async () => {
    const { user } = await renderApp();
    await user.click(
      await screen.findByRole("button", { name: /^Remove Priya Shah/ }),
    );
    expect(requestsTo("/remove-member")).toEqual([]);
    await confirm(user, "Remove");

    expect(requestsTo("/remove-member")).toMatchObject([
      { memberIdOrEmail: `mem_${acme.slug}_2`, organizationId: acme.id },
    ]);
    expect(userIdHeadersTo("/remove-member")).toEqual([alex.id]);
    expect(await screen.findByText("1 of 5 members")).toBeVisible();
    expect(rowsOf("Priya Shah")).toEqual([]);
    expect(
      await screen.findByText(
        "Priya Shah (colleague@acme.example.com) removed.",
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Team" })).toHaveFocus(),
    );
  });

  // The names must stay text: see `jsonParser` in lib/auth.ts
  it("removes a member where names look like dates", async () => {
    const name = "2026-12-25T12:00:00Z";
    server.user = { ...alex, name };
    const org = { ...acme, name, colleague: name };
    server.organizations = [org];
    server.members[acme.id] = rosterOf(org);
    const { user } = await renderApp();

    await user.click(
      await screen.findByRole("button", {
        name: new RegExp(`^Remove ${name}`),
      }),
    );
    await confirm(user, "Remove");

    await waitFor(() => expect(server.members[acme.id]).toHaveLength(1));
  });

  it("takes the page down for a member removed in another tab", async () => {
    server.organizations = [northwind, acme];
    await renderApp();
    await screen.findByText(/^Priya Shah/);

    server.members[acme.id] = server.members[acme.id].filter(
      (m) => m.userId !== alex.id,
    );
    server.organizations = [northwind];
    returnToTab();

    await screen.findByRole("heading", { name: "Page not found" });
    expect(screen.queryByText(/^Priya Shah/)).not.toBeInTheDocument();
  });
});

describe("naming a member in a confirmation", () => {
  it("names the member in the title, and the email once", async () => {
    const { user } = await renderApp();
    await user.click(
      await screen.findByRole("button", { name: /^Remove Priya Shah/ }),
    );

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { name: "Remove Priya Shah?" }),
    ).toBeVisible();
    expect(
      dialog.textContent?.split("colleague@acme.example.com"),
    ).toHaveLength(2);
  });

  it("does not repeat an email that already is the name", async () => {
    addMember({
      id: "mem_ghost",
      userId: "usr_ghost",
      name: "",
      email: "ghost@acme.example.com",
      role: "member",
    });
    const { user } = await renderApp();
    await user.click(
      await screen.findByRole("button", {
        name: /^Remove ghost@acme\.example\.com/,
      }),
    );

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("heading", {
        name: "Remove ghost@acme.example.com?",
      }),
    ).toBeVisible();
    expect(dialog).toHaveTextContent("This member loses access");
    expect(dialog.textContent?.split("ghost@acme.example.com")).toHaveLength(2);
  });

  it("keeps the Remove label while the removal is pending", async () => {
    const release = hold("/organization/remove-member");
    const { user } = await renderApp();
    await user.click(
      await screen.findByRole("button", { name: /^Remove Priya Shah/ }),
    );
    await confirm(user, "Remove");

    const removing = await screen.findByRole("button", {
      name: /^Remove Priya Shah.* \(removing\)$/,
    });
    expect(removing).toHaveTextContent(/^Remove$/);
    release();
  });
});

describe("leaving", () => {
  it("lets a member leave, then opens another workspace", async () => {
    server.organizations = [northwind, acme];
    const { user, router } = await renderApp("/northwind/settings/members");
    await rowOf("Alex Kim");
    fetchMock.mockClear();
    await user.click(
      within(await rowOf("Alex Kim")).getByRole("button", { name: "Leave" }),
    );
    await confirm(user, "Leave");

    expect(requestsTo("/organization/leave")).toMatchObject([
      { organizationId: northwind.id },
    ]);
    expect(userIdHeadersTo("/organization/leave")).toEqual([alex.id]);
    await waitFor(() => expect(router.state.location.pathname).toBe("/acme"));
    // The roster of the organization just left is not asked for again
    expect(
      fetchMock.mock.calls.filter(
        ([input]) =>
          String(input).includes("/list-members") &&
          String(input).includes(northwind.id),
      ),
    ).toEqual([]);
    // The settings keep their own switcher until the dashboard renders
    await screen.findByRole("navigation", { name: "Main" });
    await user.click(await findSwitcher("Acme Inc"));
    expect(screen.getAllByRole("menuitemradio")).toHaveLength(1);
  });

  it("keeps the focus on “Leave” when a delayed leave fails", async () => {
    server.organizations = [northwind, acme];
    const gate = Promise.withResolvers<undefined>();
    server.override = (path) =>
      path === "/organization/leave"
        ? gate.promise.then(() => failure(500))
        : undefined;
    const { user } = await renderApp("/northwind/settings/members");

    await user.click(
      within(await rowOf("Alex Kim")).getByRole("button", { name: "Leave" }),
    );
    await confirm(user, "Leave");
    const leaving = await screen.findByRole("button", {
      name: /^Leave .+ \(leaving\)$/,
    });
    expect(leaving).toHaveTextContent(/^Leave$/);
    expect(leaving).toHaveAttribute("aria-disabled", "true");
    await waitFor(() => expect(leaving).toHaveFocus());

    gate.resolve(undefined);
    expect(
      await screen.findByText("Something went wrong. Please try again."),
    ).toBeVisible();
    expect(leaving).toHaveFocus();
  });

  it("takes the page down when the leave worked but its response was lost", async () => {
    const { user } = await renderApp("/northwind/settings/members");
    const row = await rowOf("Alex Kim");
    server.override = (path) => {
      if (path !== "/organization/leave") return undefined;
      server.organizations = [acme];
      return failure(500);
    };

    await user.click(within(row).getByRole("button", { name: "Leave" }));
    await confirm(user, "Leave");
    await screen.findByRole("heading", { name: "Page not found" });
  });

  it("does not pull back a user who moved on while leaving", async () => {
    const { user, router } = await renderApp("/northwind/settings/members");
    const row = await rowOf("Alex Kim");
    const release = hold("/organization/leave");
    await user.click(within(row).getByRole("button", { name: "Leave" }));
    await confirm(user, "Leave");
    await user.click(await screen.findByRole("link", { name: "Account" }));
    await screen.findByRole("heading", { name: "Account" });
    release();
    await findSwitcher("Acme Inc");
    expect(router.state.location.pathname).toBe("/settings/account");
  });

  it("does not pull back a user whose next page is still loading", async () => {
    const { user, router } = await renderApp("/northwind/settings/members");
    const row = await rowOf("Alex Kim");
    const release = hold("/organization/leave");
    await user.click(within(row).getByRole("button", { name: "Leave" }));
    await confirm(user, "Leave");
    const finishOpening = startOpeningMembers(router, acme);
    release();
    await settle();
    finishOpening();
    await screen.findByText("Priya Shah");
    await settle();
    expect(router.state.location.pathname).toBe("/acme/settings/members");
  });

  it("keeps the page and a draft of the workspace opened while leaving", async () => {
    const { user } = await renderApp("/northwind/settings/members");
    const row = await rowOf("Alex Kim");
    const release = hold("/organization/leave");
    await user.click(within(row).getByRole("button", { name: "Leave" }));
    await confirm(user, "Leave");
    await pickWorkspace(user, "Northwind Labs", "Acme Inc");
    await user.click(await screen.findByRole("link", { name: "General" }));
    const input = await screen.findByLabelText("Workspace name");
    await user.type(input, " draft");
    release();
    await waitFor(() => expect(server.organizations).toHaveLength(1));
    await settle();
    expect(screen.getByLabelText("Workspace name")).toHaveValue(
      "Acme Inc draft",
    );
  });

  it("opens onboarding after leaving the last workspace", async () => {
    server.organizations = [northwind];
    const { user, router } = await renderApp("/northwind/settings/members");
    const row = await rowOf("Alex Kim");
    await user.click(within(row).getByRole("button", { name: "Leave" }));
    await confirm(user, "Leave");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/onboarding"),
    );
  });

  it("does not offer to leave as the only owner", async () => {
    await renderApp();
    await screen.findByText(/^Priya Shah/);

    expect(
      screen.queryByRole("button", { name: "Leave" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: /^Role of Alex Kim/ }),
    ).not.toBeInTheDocument();
  });

  it("hides leaving and stepping down while the member list is partial", async () => {
    server.override = (path) =>
      path === "/organization/list-members"
        ? Response.json({
            members: [
              {
                id: "mem_1",
                role: "owner",
                userId: alex.id,
                organizationId: acme.id,
                user: { id: alex.id, name: alex.name, email: alex.email },
              },
            ],
            total: 150,
          })
        : undefined;
    await renderApp();
    await screen.findByText("Showing 1 of 150");

    expect(
      screen.queryByRole("button", { name: "Leave" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("offers to leave once another owner remains", async () => {
    addMember(olga);
    const { user } = await renderApp();

    await user.click(
      within(await rowOf("Alex Kim")).getByRole("button", { name: "Leave" }),
    );
    await confirm(user, "Leave");

    expect(requestsTo("/organization/leave")).toHaveLength(1);
  });

  it("drops the controls once an admin demotes themselves", async () => {
    addMember(olga);
    setRole(alex.id, "admin");
    server.organizations = [{ ...acme, role: "admin" }, northwind];
    const { user } = await renderApp();

    await chooseRole(
      user,
      await screen.findByRole("combobox", { name: /^Role of Alex Kim/ }),
      "Member",
    );
    await confirm(user, "Change role");

    await waitFor(() =>
      expect(screen.queryByRole("combobox")).not.toBeInTheDocument(),
    );
    expect(within(await rowOf("Alex Kim")).getByText("Member")).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Invitations" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Remove/ }),
    ).not.toBeInTheDocument();
  });
});

it("lists members without controls when the viewer is beyond the loaded page", async () => {
  const [, colleague] = server.members[acme.id];
  server.override = (path) =>
    path === "/organization/list-members"
      ? Response.json({
          members: [{ ...colleague, user: colleague }],
          total: 101,
        })
      : undefined;
  await renderApp();

  expect(await screen.findByText("Showing 1 of 101")).toBeVisible();
  expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
});

describe("keyboard", () => {
  async function focusPicker(name: RegExp) {
    const picker = await screen.findByRole("combobox", { name });
    act(() => picker.focus());
    return picker;
  }

  it("does not choose a role for a letter typed at the closed picker", async () => {
    const { user } = await renderApp();
    const picker = await focusPicker(/^Role of Priya Shah/);

    await user.keyboard("a");

    expect(requestsTo("/update-member-role")).toEqual([]);
    expect(picker).toHaveTextContent("Member");
  });

  it.each(["{Enter}", " "])("opens the picker on %s", async (key) => {
    const { user } = await renderApp();
    await focusPicker(/^Role of Priya Shah/);

    await user.keyboard(key);

    expect(await screen.findByRole("listbox")).toBeVisible();
    expect(requestsTo("/update-member-role")).toEqual([]);
  });

  it("still matches a letter typed inside the open picker", async () => {
    const { user } = await renderApp();
    const picker = await focusPicker(/^Role of Priya Shah/);
    await user.keyboard("{Enter}");

    await user.keyboard("a{Enter}");

    expect(requestsTo("/update-member-role")).toMatchObject([
      { memberId: `mem_${acme.slug}_2`, role: "admin" },
    ]);
    expect(userIdHeadersTo("/update-member-role")).toEqual([alex.id]);
    await waitFor(() => expect(picker).toHaveTextContent("Admin"));
  });
});

it("does not open the role picker while a change is saved", async () => {
  const { user } = await renderApp();
  const picker = await screen.findByRole("combobox", {
    name: /^Role of Priya Shah/,
  });
  const release = hold("/organization/update-member-role");
  await chooseRole(user, picker, "Admin");

  await user.click(picker);

  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  release();
});

it("keeps the roster when a refresh fails, and says so", async () => {
  await renderApp();
  await screen.findByText("Priya Shah");

  server.override = (path) =>
    path === "/organization/list-members" ? failure(500) : undefined;
  returnToTab();

  expect(await screen.findByText(/^Could not load members/)).toBeVisible();
  expect(screen.getByText("Priya Shah")).toBeInTheDocument();
});

it("shows a generic message for an unexpected error", async () => {
  // What the API answers to an unexpected error
  server.override = (path) =>
    path === "/organization/list-members"
      ? Response.json({ error: "Internal Server Error" }, { status: 500 })
      : undefined;
  await renderApp();

  expect(
    await screen.findByText("Could not load members. Please try again."),
  ).toBeVisible();
});
