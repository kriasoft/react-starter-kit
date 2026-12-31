/** @file Changing the name and the URL of an organization, and deleting it. */

import { msg } from "@lingui/core/macro";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, onTestFinished } from "vitest";

import {
  acme,
  alex,
  expectAnnouncement,
  failure,
  findSwitcher,
  hold,
  northwind,
  pickWorkspace,
  renderApp,
  requestsTo,
  returnToTab,
  sam,
  server,
  settle,
  startOpeningMembers,
  userIdHeadersTo,
} from "#components/test-app";
import { i18n } from "#lib/i18n";

const notAMember = "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION";

const renderPage = () => renderApp("/acme/settings/general");
const findNameInput = () => screen.findByLabelText("Workspace name");
const findDeleteButton = () =>
  screen.findByRole("button", { name: "Delete workspace" });

async function rename(user: UserEvent, name: string) {
  const input = await findNameInput();
  await user.clear(input);
  await user.type(input, `${name}{Enter}`);
}

/** Opens the dialog, types the name, and returns the button that deletes. */
async function prepareDeletion(user: UserEvent, typed = "Acme Inc") {
  await user.click(await findDeleteButton());
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByRole("textbox"), typed);
  return dialog.getByRole("button", { name: "Delete workspace" });
}

describe("rename", () => {
  it("shows the new name everywhere, without the spaces around it", async () => {
    const { user } = await renderPage();
    await rename(user, "  Globex Inc. ");
    await findSwitcher("Globex Inc.");
    await screen.findByText("Settings of Globex Inc.");
    await screen.findByText("Name saved.");
    expect(requestsTo("/organization/update")).toEqual([
      { organizationId: acme.id, data: { name: "Globex Inc." } },
    ]);
    expect(userIdHeadersTo("/organization/update")).toEqual([alex.id]);
    expect(new Set(userIdHeadersTo("/get-active-member-role"))).toEqual(
      new Set([alex.id]),
    );

    // Somebody else renames it
    server.organizations = [{ ...acme, name: "Initech" }];
    returnToTab();
    await findSwitcher("Initech");
    expect(screen.queryByText("Name saved.")).toBeNull();
  });

  it("tells apart names that become equal", async () => {
    const { user } = await renderPage();
    await rename(user, "northwind labs");
    await screen.findByText(`Settings of northwind labs (${acme.slug})`);
  });

  it("keeps the new name when the refetch fails", async () => {
    const { user } = await renderPage();
    await findNameInput();
    server.override = (path) =>
      path === "/organization/list" ? failure(503) : undefined;
    const before = requestsTo("/organization/list").length;
    await rename(user, "Globex");
    await waitFor(() =>
      expect(requestsTo("/organization/list").length).toBeGreaterThan(before),
    );
    await settle();
    await findSwitcher("Globex");
  });

  it("does not send an unchanged name", async () => {
    const { user } = await renderPage();
    const input = await findNameInput();
    const button = screen.getByRole("button", { name: "Save name" });
    await user.click(button);
    await user.type(input, "  {Enter}");
    expect(button).toHaveAttribute("aria-disabled", "true");
    await settle();
    expect(requestsTo("/organization/update")).toEqual([]);

    await user.type(input, "2");
    expect(button).toHaveAttribute("aria-disabled", "false");
    await user.click(button);
    await screen.findByText("Name saved.");
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveFocus();
  });

  it("counts a lost response as saved", async () => {
    const { user } = await renderPage();
    await findNameInput();
    server.override = (path) => {
      if (path !== "/organization/update") return undefined;
      server.organizations = [{ ...acme, name: "Globex" }];
      throw new TypeError("Failed to fetch");
    };
    await rename(user, "Globex");
    await screen.findByText("Name saved.");
    expect(screen.queryByRole("alert")).toBeNull();

    // The form follows the name again
    server.organizations = [{ ...acme, name: "Initech" }];
    returnToTab();
    await findSwitcher("Initech");
    expect(await findNameInput()).toHaveValue("Initech");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the name that somebody else gave it right after", async () => {
    const { user } = await renderPage();
    const input = await findNameInput();
    server.override = (path) => {
      if (path !== "/organization/update") return undefined;
      server.organizations = [{ ...acme, name: "Initech" }];
      return Response.json({ ...acme, name: "Globex" });
    };
    await rename(user, "Globex");
    await findSwitcher("Initech");
    await settle();
    expect(input).toHaveValue("Initech");
    expect(screen.queryByText("Name saved.")).toBeNull();
    // A new draft stays
    await user.type(input, " 2");
    expect(input).toHaveValue("Initech 2");
  });

  it("keeps the draft after a failure", async () => {
    const { user } = await renderPage();
    await findNameInput();
    server.override = (path) =>
      path === "/organization/update"
        ? failure(500, undefined, "Try later")
        : undefined;
    await rename(user, "Globex");
    expect(await screen.findByRole("alert")).toHaveTextContent("Try later");
    expect(await findNameInput()).toHaveValue("Globex");
    await findSwitcher("Acme Inc");
  });
});

describe("the URL", () => {
  const findSlugInput = () => screen.findByLabelText("Workspace URL");

  it("does not announce a rename as a switch", async () => {
    const { user } = await renderApp("/northwind/settings/general");
    await pickWorkspace(user, "Northwind Labs", "Acme Inc");
    await expectAnnouncement("Switched to Acme Inc");
    const input = await findNameInput();
    await user.clear(input);
    await user.type(input, "Acme Two{Enter}");
    await findSwitcher("Acme Two");
    await expectAnnouncement("Switched to Acme Inc");
  });

  async function changeSlug(user: UserEvent, slug: string) {
    const input = await findSlugInput();
    await user.clear(input);
    await user.type(input, `${slug}{Enter}`);
  }

  it("changes, and the page moves along without a history entry", async () => {
    const { user, router } = await renderPage();
    await screen.findByText(/links and bookmarks to them stop working/);
    const historyLength = router.history.length;
    await changeSlug(user, "Acme Labs");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        "/acme-labs/settings/general",
      ),
    );
    expect(router.history.length).toBe(historyLength);
    expect(screen.getByText("URL saved.")).toBeVisible();
    expect(await findSlugInput()).toHaveValue("acme-labs");
    expect(requestsTo("/organization/update")).toEqual([
      { organizationId: acme.id, data: { slug: "acme-labs" } },
    ]);
    expect(screen.getByRole("link", { name: "Members" })).toHaveAttribute(
      "href",
      "/acme-labs/settings/members",
    );

    // Somebody else changes it
    server.organizations = [northwind, { ...acme, slug: "acme-hq" }];
    returnToTab();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/acme-hq/settings/general"),
    );
    expect(screen.queryByText("URL saved.")).toBeNull();
  });

  it("does not change the URL of the page that is opening instead", async () => {
    const { user, router } = await renderPage();
    const release = hold("/organization/update");
    await changeSlug(user, "acme-labs");
    const finishOpening = startOpeningMembers(router, northwind);
    release();
    await settle();
    expect(router.state.location.pathname).toBe("/northwind/settings/members");
    finishOpening();
    await screen.findByText("Dana Ortiz");
  });

  it("says when it is taken, at the field, and keeps the draft", async () => {
    const { user, router } = await renderPage();
    await changeSlug(user, "northwind");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "“northwind” is already taken.",
    );
    expect(await findSlugInput()).toHaveFocus();
    expect(await findSlugInput()).toHaveValue("northwind");
    expect(router.state.location.pathname).toBe("/acme/settings/general");
  });

  it("leaves the focus alone when the language changes the message", async () => {
    const { user } = await renderPage();
    await changeSlug(user, "northwind");
    const alert = await screen.findByRole("alert");
    const button = screen.getByRole("button", { name: "Save URL" });
    act(() => button.focus()); // In the same form, where the field may take it

    const slug = "";
    const { id } =
      msg`“${slug}” is already taken. Try adding a word, such as your city or team.`;
    onTestFinished(() => act(() => i18n.activate("en")));
    act(() =>
      i18n.loadAndActivate({
        locale: "pl",
        messages: { [id]: "„{slug}” jest już zajęty." },
      }),
    );

    expect(alert).toHaveTextContent("„northwind” jest już zajęty.");
    expect(button).toHaveFocus();
  });

  it("does not send an unchanged URL", async () => {
    const { user } = await renderPage();
    const input = await findSlugInput();
    const button = screen.getByRole("button", { name: "Save URL" });
    // Changed since by somebody else, which this page does not know
    server.organizations = [northwind, { ...acme, slug: "acme-hq" }];
    await user.click(button);
    await user.type(input, "{Enter}");
    expect(button).toHaveAttribute("aria-disabled", "true");
    await settle();
    expect(requestsTo("/organization/update")).toEqual([]);

    await user.type(input, "-labs");
    expect(button).toHaveAttribute("aria-disabled", "false");
    await user.click(button);
    await screen.findByText("URL saved.");
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveFocus();
  });

  it("follows a change whose response was lost", async () => {
    const { user, router } = await renderPage();
    await findSlugInput();
    server.override = (path) => {
      if (path !== "/organization/update") return undefined;
      server.organizations = [northwind, { ...acme, slug: "acme-labs" }];
      throw new TypeError("Failed to fetch");
    };
    await changeSlug(user, "acme-labs");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        "/acme-labs/settings/general",
      ),
    );
    await screen.findByText("URL saved.");
    expect(screen.queryByRole("alert")).toBeNull();

    // The form follows the slug again
    server.organizations = [northwind, { ...acme, slug: "initech" }];
    returnToTab();
    await waitFor(async () =>
      expect(await findSlugInput()).toHaveValue("initech"),
    );
  });

  it("keeps the caret when it replaces what a URL cannot have", async () => {
    const { user } = await renderPage();
    const input = await findSlugInput();
    await user.click(input);
    await user.keyboard("{Home}New ");
    expect(input).toHaveValue("new-acme");
  });

  it("does not take the focus from another field to show a refusal", async () => {
    const { user } = await renderPage();
    const release = hold("/organization/update");
    await changeSlug(user, "northwind");
    const nameInput = await findNameInput();
    await user.click(nameInput);
    release();
    await screen.findByText(/is already taken/);
    expect(nameInput).toHaveFocus();
  });

  it("stays with the workspace when its new URL was another one's", async () => {
    const { user, router } = await renderPage();
    await findSlugInput();
    // Renamed in another tab, which this one has not heard of
    server.organizations = [{ ...northwind, slug: "northwind-labs" }, acme];
    const release = hold("/organization/list");
    await changeSlug(user, "northwind");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        "/northwind/settings/general",
      ),
    );
    expect(await findNameInput()).toHaveValue(acme.name);
    release();
  });
});

it.each([
  ["name", "Workspace name", "Globex"],
  ["URL", "Workspace URL", "globex"],
])(
  "leads to the login page when the session has ended before a new %s",
  async (_, label, value) => {
    const { user, router } = await renderPage();
    const input = await screen.findByLabelText(label);
    server.user = null;
    server.override = (path) =>
      path === "/organization/update" ? failure(401) : undefined;
    await user.clear(input);
    await user.type(input, `${value}{Enter}`);
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(router.state.location.search).toMatchObject({
      returnTo: "/acme/settings/general",
    });
  },
);

describe("permissions", () => {
  it("shows a member the name and URL, without fields", async () => {
    await renderApp("/northwind/settings/general");
    expect(
      await screen.findAllByText("Only owners and admins can change it."),
    ).toHaveLength(2);
    expect(screen.getByText(/\/northwind$/)).toBeVisible();
    expect(screen.queryByLabelText("Workspace URL")).toBeNull();
    expect(screen.queryByLabelText("Workspace name")).toBeNull();
    expect(screen.queryByText("Delete workspace")).toBeNull();
  });

  it("shows a name with tags as it has to be typed", async () => {
    const name = "Acme <b>West</b>";
    server.organizations = [{ ...acme, name, plan: undefined }, northwind];
    const { user } = await renderPage();
    const button = await prepareDeletion(user, name);
    expect(button).toBeEnabled();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(`Delete ${name}?`);
    expect(dialog).toHaveTextContent(`Type ${name} to confirm`);
  });

  it("lets an admin rename but not delete", async () => {
    server.organizations = [{ ...acme, plan: undefined, role: "admin" }];
    await renderPage();
    await findNameInput();
    await settle();
    expect(screen.queryByText("Delete workspace")).toBeNull();
  });

  it.each([
    [403, notAMember, /^You don’t have access to this workspace/],
    [403, undefined, /^Could not load your role/], // Not from the API
    [400, undefined, /^Could not load your role/],
  ])(
    "shows only the error when the role fails with %i %s",
    async (status, code, message) => {
      server.override = (path) =>
        path === "/organization/get-active-member-role"
          ? failure(status, code)
          : undefined;
      await renderPage();
      expect(await screen.findByRole("alert")).toHaveTextContent(message);
      expect(screen.queryByRole("heading", { name: "Name" })).toBeNull();
      expect(screen.queryByRole("heading", { name: "URL" })).toBeNull();
      expect(screen.queryByText("Delete workspace")).toBeNull();
    },
  );

  it("explains a role that fails without a message, as from a proxy", async () => {
    server.override = (path) =>
      path === "/organization/get-active-member-role"
        ? new Response(null, { status: 502 })
        : undefined;
    await renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load your role: Something went wrong. Please try again.",
    );
  });

  it("removes the cards on losing access until it is back, but not on a failed refresh", async () => {
    const { user } = await renderPage();
    await user.type(await findNameInput(), " 2");
    let denied = false;
    server.override = (path) =>
      path === "/organization/get-active-member-role"
        ? denied
          ? failure(403, notAMember)
          : failure(400)
        : undefined;
    returnToTab();
    await screen.findByText(/^Could not load your role/);
    expect(await findNameInput()).toHaveValue("Acme Inc 2");
    denied = true;
    returnToTab();
    await screen.findByText(/^You don’t have access to this workspace/);
    expect(screen.queryByRole("heading", { name: "Name" })).toBeNull();

    // A failure after the denial must not bring the old role back
    denied = false;
    const before = requestsTo("/organization/get-active-member-role").length;
    returnToTab();
    await waitFor(() =>
      expect(
        requestsTo("/organization/get-active-member-role").length,
      ).toBeGreaterThan(before),
    );
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(/^You don’t have/);
    expect(screen.queryByRole("heading", { name: "Name" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "URL" })).toBeNull();
    expect(screen.queryByText("Delete workspace")).toBeNull();

    server.override = undefined;
    returnToTab();
    expect(await findNameInput()).toHaveValue("Acme Inc");
    await findDeleteButton();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("delete", () => {
  beforeEach(() => {
    server.organizations = [northwind, { ...acme, plan: undefined }];
  });

  it("needs the name, then opens another workspace without showing onboarding", async () => {
    const { user, router } = await renderPage();
    const visited: string[] = [];
    router.subscribe("onBeforeLoad", ({ toLocation }) => {
      visited.push(toLocation.pathname);
    });
    const button = await prepareDeletion(user, "Acme");
    expect(button).toBeDisabled();
    // Past the disabled button
    fireEvent.submit(screen.getByRole("textbox"));
    await settle();
    expect(requestsTo("/organization/delete")).toEqual([]);
    await user.type(screen.getByRole("textbox"), " Inc");
    await user.click(button);

    await findSwitcher("Northwind Labs");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/northwind"),
    );
    await expectAnnouncement("Switched to Northwind Labs");
    expect(visited).not.toContain("/onboarding");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("opens the first of the others in the switcher", async () => {
    const birch = {
      ...northwind,
      id: "org_birch_1",
      name: "Birch",
      slug: "birch-2",
    };
    const twin = { ...birch, id: "org_birch_2", slug: "birch-1" };
    server.organizations = [...server.organizations, birch, twin];
    const { user } = await renderPage();
    await user.click(await prepareDeletion(user));
    await findSwitcher("Birch (birch-1)");
  });

  it("leads to onboarding from the last workspace", async () => {
    server.organizations = [{ ...acme, plan: undefined }];
    const { user, router } = await renderPage();
    await user.click(await prepareDeletion(user));
    await screen.findByText("Create your workspace");
    expect(router.state.location.pathname).toBe("/onboarding");
    // The dialog took the focus with it
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 })).toHaveFocus(),
    );
  });

  it("is sent once, and locks the dialog meanwhile", async () => {
    const { user } = await renderPage();
    const button = await prepareDeletion(user);
    const release = hold("/organization/delete");
    await user.dblClick(button);
    await user.keyboard("{Escape}{Enter}");
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    release();
    await findSwitcher("Northwind Labs");
    expect(requestsTo("/organization/delete")).toHaveLength(1);
  });

  it("does nothing on Enter while the dialog animates out", async () => {
    const { user } = await renderPage();
    await prepareDeletion(user);
    // Radix keeps the content mounted for an exit animation
    const style = document.createElement("style");
    style.textContent = `[role="dialog"][data-state="closed"] { animation-name: exit; }`;
    document.head.append(style);
    try {
      await user.keyboard("{Escape}");
      const input = screen.getByLabelText(/^Type Acme Inc/);
      expect(input.closest("[role=dialog]")).toHaveAttribute(
        "data-state",
        "closed",
      );
      fireEvent.submit(input);
      await settle();
      expect(requestsTo("/organization/delete")).toEqual([]);
    } finally {
      style.remove();
    }
  });

  it("leaves the user on the page they went back to meanwhile", async () => {
    // Not a page of the organization, which would be gone too
    const { user, router } = await renderApp("/settings/account");
    await user.click(await screen.findByRole("link", { name: "General" }));
    const button = await prepareDeletion(user);
    const release = hold("/organization/delete");
    await user.click(button);
    act(() => router.history.back());
    await screen.findByRole("heading", { name: "Account" });
    release();
    await findSwitcher("Northwind Labs");
    await settle();
    expect(router.state.location.pathname).toBe("/settings/account");
  });

  it("closes the dialog when Back leads to another workspace", async () => {
    // The name typed for one also confirms the other
    const twin = {
      ...northwind,
      name: acme.name,
      role: "owner",
      plan: undefined,
    };
    server.organizations = [twin, { ...acme, plan: undefined }];
    const labelOf = ({ slug }: { slug: string }) => `Acme Inc (${slug})`;
    // Loads the other role too, or its loading would close the dialog
    const { user, router } = await renderApp("/northwind/settings/general");
    await findDeleteButton();
    await user.click(await findSwitcher(labelOf(twin)));
    await user.click(
      await screen.findByRole("menuitemradio", {
        name: `Acme Inc ${acme.slug}`,
      }),
    );
    await findSwitcher(labelOf(acme));
    await prepareDeletion(user);
    act(() => router.history.back());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await findSwitcher(labelOf(twin));
    expect(requestsTo("/organization/delete")).toEqual([]);
  });

  it("counts a lost response as success", async () => {
    const { user } = await renderPage();
    const button = await prepareDeletion(user);
    server.override = (path) => {
      if (path !== "/organization/delete") return undefined;
      server.organizations = [northwind];
      throw new TypeError("Failed to fetch");
    };
    await user.click(button);
    await findSwitcher("Northwind Labs");
    await screen.findByRole("heading", { name: /^Welcome/ });
  });

  it("leaves the page also when a refetch drops the workspace first", async () => {
    const { user, router } = await renderPage();
    const button = await prepareDeletion(user);
    const release = hold("/organization/delete");
    await user.click(button);
    server.organizations = [northwind];
    await returnToTab();
    await settle();
    release();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/northwind"),
    );
  });

  it("does not count a firewall's refusals as success", async () => {
    const { user, router } = await renderPage();
    const button = await prepareDeletion(user);
    server.override = (path) =>
      path.startsWith("/organization/")
        ? new Response(null, { status: 403 })
        : undefined;
    await user.click(button);
    await within(screen.getByRole("dialog")).findByRole("alert");
    expect(router.state.location.pathname).toBe("/acme/settings/general");
  });

  it("succeeds on a retry when the connection was lost after the deletion", async () => {
    const { user, router } = await renderPage();
    const button = await prepareDeletion(user);
    server.override = (path) => {
      if (path === "/organization/delete") {
        server.organizations = [northwind];
      }
      throw new TypeError("Failed to fetch");
    };
    await user.click(button);
    await within(screen.getByRole("dialog")).findByRole("alert");
    expect(
      within(screen.getByRole("dialog")).getByRole("textbox"),
    ).toHaveFocus();
    await settle();
    server.override = undefined;
    await user.click(button);
    await findSwitcher("Northwind Labs");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/northwind"),
    );
    expect(requestsTo("/organization/delete")).toHaveLength(2);
  });

  it("returns the focus when canceled", async () => {
    const { user } = await renderPage();
    await prepareDeletion(user);
    await user.keyboard("{Escape}");
    await waitFor(async () => expect(await findDeleteButton()).toHaveFocus());
  });

  it("accepts the name with an accent typed another way", async () => {
    server.organizations = [{ ...acme, name: "Cafe\u0301", plan: undefined }];
    const { user } = await renderPage();
    expect(await prepareDeletion(user, "Caf\u00e9")).toBeEnabled();
  });

  it.each([
    ["Alex’s workspace", "Alex's workspace"],
    ["Alex's workspace", "Alex’s workspace"],
    ['The "Best" Co', "The “Best” Co"],
  ])("accepts the other quotes for %s", async (name, typed) => {
    server.organizations = [{ ...acme, name, plan: undefined }];
    const { user } = await renderPage();
    expect(await prepareDeletion(user, typed)).toBeEnabled();
  });

  it("refuses an empty confirmation of a name of only spaces", async () => {
    server.organizations = [{ ...acme, name: "   ", plan: undefined }];
    const { user } = await renderPage();
    await user.click(await findDeleteButton());
    const dialog = within(await screen.findByRole("dialog"));
    expect(
      dialog.getByRole("button", { name: "Delete workspace" }),
    ).toBeDisabled();
    fireEvent.submit(dialog.getByRole("textbox"));
    await settle();
    expect(requestsTo("/organization/delete")).toEqual([]);
  });

  it.each(["admin", "member"])(
    "updates the page of an owner demoted to %s meanwhile",
    async (role) => {
      const { user } = await renderPage();
      const button = await prepareDeletion(user);
      server.organizations = [northwind, { ...acme, role, plan: undefined }];
      await user.click(button);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.queryByText("Delete workspace")).toBeNull();
      expect(screen.queryByLabelText("Workspace name") !== null).toBe(
        role === "admin",
      );
      expect(requestsTo("/organization/delete")).toHaveLength(1);
      expect(server.organizations).toHaveLength(2);
    },
  );

  it("does nothing for the next user", async () => {
    const { user } = await renderPage();
    const button = await prepareDeletion(user);
    server.user = sam;
    await user.click(button);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.organizations).toHaveLength(2);
  });

  it("takes the page down for another member", async () => {
    server.organizations = [northwind, { ...acme, role: "member" }];
    await renderPage();
    await screen.findAllByText("Only owners and admins can change it.");
    server.organizations = [northwind];
    returnToTab();
    await screen.findByRole("heading", { name: "Page not found" });
  });
});

describe("delete with a subscription", () => {
  it.each(["active", "trialing", "past_due", "unpaid", "paused"] as const)(
    "asks to cancel it first while it is %s, with a link to billing",
    async (status) => {
      server.organizations = [{ ...acme, subscription: { status } }];
      await renderPage();
      const notice = await screen.findByText(
        /^The workspace still has a subscription/,
      );
      expect(
        within(notice).getByRole("link", { name: "Billing" }),
      ).toHaveAttribute("href", "/acme/settings/billing");
      // The row can be stale, so only the API refuses
      expect(await findDeleteButton()).toBeEnabled();
    },
  );

  const cancelAt = "2030-03-04T12:00:00.000Z";

  it.each([
    [
      "or can be ended now",
      { stripeSubscriptionId: "sub_1", expectedCancelAt: cancelAt },
      ", or end the subscription now in Billing.",
    ],
    ["and no more", null, ". See Billing."],
  ])("says when a canceled one ends, %s", async (_, endNow, rest) => {
    server.organizations = [{ ...acme, subscription: { cancelAt, endNow } }];
    await renderPage();
    const date = new Date(cancelAt).toLocaleDateString(undefined, {
      dateStyle: "medium",
    });
    expect(
      await screen.findByText(/^The subscription ends on/),
    ).toHaveTextContent(
      `ends on ${date}. You can delete the workspace after that${rest}`,
    );
  });

  it("says that a refused deletion did not happen, and why", async () => {
    const { user } = await renderPage();
    await user.click(await prepareDeletion(user));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      /^Not deleted: .*subscription must end first/,
    );
    expect(
      within(alert).getByRole("link", { name: "Billing" }),
    ).toHaveAttribute("href", "/acme/settings/billing");
    expect(server.organizations).toHaveLength(2);
  });

  it("does not send anyone to Billing while it is off", async () => {
    server.isBillingEnabled = false;
    const { user } = await renderPage();
    await user.click(await prepareDeletion(user));
    const dialog = within(screen.getByRole("dialog"));
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "Contact support to delete the workspace.",
    );
    expect(dialog.queryByRole("link")).toBeNull();
    // Nor the notice on the page behind
    const main = screen.getByRole("main", { hidden: true });
    expect(main).not.toHaveTextContent("subscription");
  });
});
