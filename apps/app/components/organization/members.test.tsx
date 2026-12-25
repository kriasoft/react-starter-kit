/** @file Changing and removing members, and leaving, on the Members page. */

import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  acme,
  alex,
  failure,
  fetchMock,
  hold,
  northwind,
  pick,
  renderApp,
  returnToTab,
  type FakeMember,
  server,
} from "./test-app";

const requestsTo = (path: string) =>
  fetchMock.mock.calls
    .filter(([input]) => String(input).includes(path))
    .map(([, init]) => JSON.parse(String(init?.body ?? "null")));

const rowsOf = (name: string) =>
  screen
    .queryAllByText(new RegExp(`^${name}`))
    .map((element) => element.closest("li"))
    .filter((item) => item !== null);

/** The team row of a member, by the start of the name. The header shows names too. */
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

/** Answers the open confirmation. */
async function confirm(
  user: Awaited<ReturnType<typeof renderApp>>["user"],
  label: string,
) {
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
    expect(
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Owner", "Admin", "Member"]);

    await user.selectOptions(select, "admin");

    expect(requestsTo("/update-member-role")).toMatchObject([
      {
        memberId: `mem_${acme.slug}_2`,
        role: "admin",
        organizationId: acme.id,
      },
    ]);
    await waitFor(() => expect(select).toHaveValue("admin"));
    expect(
      await screen.findByText("The role of Priya Shah is now Admin."),
    ).toBeInTheDocument();
  });

  it("shows the new role while it is saved, and drops the error of an earlier try", async () => {
    const { user } = await renderApp();
    const select = await screen.findByRole("combobox", {
      name: /^Role of Priya Shah/,
    });
    server.override = (path) =>
      path === "/organization/update-member-role"
        ? failure(500, undefined, "Try later")
        : undefined;
    await user.selectOptions(select, "admin");
    expect(await screen.findByText("Try later")).toBeVisible();
    expect(select).toHaveValue("member");

    server.override = undefined;
    const release = hold("/organization/update-member-role");
    await user.selectOptions(select, "admin");

    expect(select).toHaveValue("admin");
    expect(screen.queryByText("Try later")).not.toBeInTheDocument();
    release();
  });

  it("asks before making someone an owner", async () => {
    const { user } = await renderApp();
    const select = await screen.findByRole("combobox", {
      name: /^Role of Priya Shah/,
    });

    await user.selectOptions(select, "owner");
    await confirm(user, "Cancel");

    expect(requestsTo("/update-member-role")).toEqual([]);
    expect(select).toHaveValue("member");
    await waitFor(() => expect(select).toHaveFocus());

    await user.selectOptions(select, "owner");
    await confirm(user, "Make owner");

    expect(requestsTo("/update-member-role")).toMatchObject([
      { role: "owner" },
    ]);
  });

  it("does not let an admin make someone an owner, or touch an owner", async () => {
    addMember(olga);
    setRole(alex.id, "admin");
    server.organizations = [{ ...acme, role: "admin" }, northwind];
    await renderApp();

    const select = await screen.findByRole("combobox", {
      name: /^Role of Priya Shah/,
    });
    expect(
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Admin", "Member"]);
    const owner = await rowOf("Olga Owner");
    expect(within(owner).queryByRole("combobox")).not.toBeInTheDocument();
    expect(
      within(owner).queryByRole("button", { name: /^Remove/ }),
    ).not.toBeInTheDocument();
  });

  it("gives a member no controls over others", async () => {
    server.activeId = northwind.id;
    await renderApp();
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
    expect(await screen.findByText("1 member")).toBeVisible();
    expect(rowsOf("Priya Shah")).toEqual([]);
    expect(await screen.findByText("Priya Shah removed.")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Team" })).toHaveFocus(),
    );
  });

  it("sends a member removed in another tab to onboarding", async () => {
    server.organizations = [northwind, acme];
    const { router } = await renderApp();
    await screen.findByText(/^Priya Shah/);

    // Another tab removes Alex. The session still names Acme, which the list
    // no longer has.
    server.members[acme.id] = server.members[acme.id].filter(
      (m) => m.userId !== alex.id,
    );
    server.organizations = [northwind];
    returnToTab();

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/onboarding"),
    );
  });
});

describe("leaving", () => {
  it("lets a member leave, then sends them to onboarding with their other organizations", async () => {
    server.organizations = [northwind, acme];
    server.activeId = northwind.id;
    const { user, router } = await renderApp();

    await user.click(
      within(await rowOf("Alex Kim")).getByRole("button", { name: "Leave" }),
    );
    await confirm(user, "Leave");

    expect(requestsTo("/organization/leave")).toMatchObject([
      { organizationId: northwind.id },
    ]);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/onboarding"),
    );
    expect(server.organizations.map(({ id }) => id)).toEqual([acme.id]);
  });

  it("moves on when the leave worked but its response was lost", async () => {
    server.activeId = northwind.id;
    const { user, router } = await renderApp();
    const row = await rowOf("Alex Kim");
    server.override = (path) => {
      if (path !== "/organization/leave") return undefined;
      server.organizations = [acme];
      server.activeId = null;
      return failure(500);
    };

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

    await user.selectOptions(
      await screen.findByRole("combobox", { name: /^Role of Alex Kim/ }),
      "member",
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

describe("while switching", () => {
  it("disables the member actions", async () => {
    const { user } = await renderApp();
    await screen.findByText(/^Priya Shah/);
    const release = hold("/organization/set-active");

    await pick(user, "Acme Inc", "Northwind Labs");

    expect(
      screen.getByRole("combobox", { name: /^Role of Priya Shah/ }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /^Remove Priya Shah/ }),
    ).toBeDisabled();
    release();
  });
});
