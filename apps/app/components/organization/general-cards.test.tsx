/** @file Renaming and deleting the active organization. */

import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import {
  acme,
  alex,
  expectAnnouncement,
  failure,
  findSwitcher,
  hold,
  northwind,
  pickOrganization,
  renderApp,
  requestsTo,
  returnToTab,
  sam,
  server,
  settle,
  userIdHeadersTo,
} from "#components/test-app";

const notAMember = "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION";

const renderPage = () => renderApp("/settings/general");
const findNameInput = () => screen.findByLabelText("Organization name");
const findDeleteButton = () =>
  screen.findByRole("button", { name: "Delete organization" });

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
  return dialog.getByRole("button", { name: "Delete organization" });
}

describe("rename", () => {
  it("shows the new name everywhere, without the spaces around it", async () => {
    const { user } = await renderPage();
    await rename(user, "  Globex ");
    await findSwitcher("Globex");
    await screen.findByText("Settings of Globex.");
    await screen.findByText("Name saved.");
    expect(requestsTo("/organization/update")).toEqual([
      { organizationId: acme.id, data: { name: "Globex" } },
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
    await screen.findByText(
      `Settings of northwind labs (${acme.id.slice(-6)}).`,
    );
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

  it("leads to the login page once the session has ended", async () => {
    const { user, router } = await renderPage();
    await findNameInput();
    server.user = null;
    server.override = (path) =>
      path === "/organization/update" ? failure(401) : undefined;
    await rename(user, "Globex");
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(router.state.location.search).toMatchObject({
      returnTo: "/settings/general",
    });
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

describe("permissions", () => {
  it("shows a member the name only", async () => {
    server.activeId = northwind.id;
    await renderPage();
    await screen.findByText("Only owners and admins can change it.");
    expect(screen.queryByLabelText("Organization name")).toBeNull();
    expect(screen.queryByText("Delete organization")).toBeNull();
  });

  it("lets an admin rename but not delete", async () => {
    server.organizations = [{ ...acme, plan: undefined, role: "admin" }];
    await renderPage();
    await findNameInput();
    await settle();
    expect(screen.queryByText("Delete organization")).toBeNull();
  });

  it.each([
    [403, notAMember, /^You don’t have access to this organization/],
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
      expect(screen.queryByText("Delete organization")).toBeNull();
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
    await screen.findByText(/^You don’t have access to this organization/);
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
    expect(screen.queryByText("Delete organization")).toBeNull();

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

  it("needs the name, then opens another organization without showing onboarding", async () => {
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
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    await expectAnnouncement("Now in Northwind Labs");
    expect(server.activeId).toBe(northwind.id);
    expect(userIdHeadersTo("/organization/set-active")).toEqual([alex.id]);
    expect(visited).not.toContain("/onboarding");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("opens the first of the others in the switcher", async () => {
    const birch = { ...northwind, id: "org_birch_2", name: "Birch" };
    const twin = { ...birch, id: "org_birch_1" };
    server.organizations = [...server.organizations, birch, twin];
    const { user } = await renderPage();
    await user.click(await prepareDeletion(user));
    await findSwitcher("Birch (irch_1)");
    expect(server.activeId).toBe(twin.id);
  });

  it("leads to onboarding from the last organization", async () => {
    server.organizations = [{ ...acme, plan: undefined }];
    const { user, router } = await renderPage();
    await user.click(await prepareDeletion(user));
    await screen.findByText("Set up your organization");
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
    const { user, router } = await renderApp("/settings/members");
    await user.click(await screen.findByRole("link", { name: "General" }));
    const button = await prepareDeletion(user);
    const release = hold("/organization/delete");
    await user.click(button);
    act(() => router.history.back());
    await screen.findByRole("heading", { name: "Members" });
    release();
    await findSwitcher("Northwind Labs");
    await screen.findByText("Dana Ortiz");
    await settle();
    expect(router.state.location.pathname).toBe("/settings/members");
  });

  it("is locked while the organization is changing", async () => {
    const { user } = await renderPage();
    const button = await findDeleteButton();
    const release = hold("/organization/set-active");
    await pickOrganization(user, "Acme Inc", "Northwind Labs");
    expect(button).toBeDisabled();
    release();
    await findSwitcher("Northwind Labs");
  });

  it("closes the dialog when another tab switches the organization", async () => {
    // The name typed for one also confirms the other
    const twin = {
      ...northwind,
      name: acme.name,
      role: "owner",
      plan: undefined,
    };
    server.organizations = [twin, { ...acme, plan: undefined }];
    const switchElsewhere = async ({ id }: { id: string }) => {
      server.activeId = id;
      returnToTab();
      await findSwitcher(`Acme Inc (${id.slice(-6)})`);
    };
    const { user } = await renderPage();
    await findDeleteButton();
    // Loads the other role too, or its loading would close the dialog
    await switchElsewhere(twin);
    await findDeleteButton();
    await switchElsewhere(acme);
    await prepareDeletion(user);
    server.activeId = twin.id;
    returnToTab();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(requestsTo("/organization/delete")).toEqual([]);
  });

  it("counts a lost response as success", async () => {
    const { user } = await renderPage();
    const button = await prepareDeletion(user);
    server.override = (path) => {
      if (path !== "/organization/delete") return undefined;
      server.organizations = [northwind];
      server.activeId = null;
      throw new TypeError("Failed to fetch");
    };
    await user.click(button);
    await findSwitcher("Northwind Labs");
  });

  it("does not count a firewall's refusals as success", async () => {
    const { user } = await renderPage();
    const button = await prepareDeletion(user);
    server.override = (path) =>
      path.startsWith("/organization/")
        ? new Response(null, { status: 403 })
        : undefined;
    await user.click(button);
    await within(screen.getByRole("dialog")).findByRole("alert");
    expect(server.activeId).toBe(acme.id);
  });

  it("succeeds on a retry when the connection was lost after the deletion", async () => {
    const { user, router } = await renderPage();
    const button = await prepareDeletion(user);
    server.override = (path) => {
      if (path === "/organization/delete") {
        server.organizations = [northwind];
        server.activeId = null;
      }
      throw new TypeError("Failed to fetch");
    };
    await user.click(button);
    await within(screen.getByRole("dialog")).findByRole("alert");
    await settle();
    server.override = undefined;
    await user.click(button);
    await findSwitcher("Northwind Labs");
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(requestsTo("/organization/delete")).toHaveLength(2);
  });

  it("keeps the organization that another tab has switched to", async () => {
    const zephyr = { ...northwind, id: "org_zephyr", name: "Zephyr" };
    const { user } = await renderPage();
    const button = await prepareDeletion(user);
    // Created there, so this tab's list does not have it yet
    server.organizations = [...server.organizations, zephyr];
    server.activeId = zephyr.id;
    await user.click(button);
    await findSwitcher("Zephyr");
    expect(requestsTo("/organization/set-active")).toEqual([]);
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
    ["Alex’s organization", "Alex's organization"],
    ["Alex's organization", "Alex’s organization"],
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
      dialog.getByRole("button", { name: "Delete organization" }),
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
      expect(screen.queryByText("Delete organization")).toBeNull();
      expect(screen.queryByLabelText("Organization name") !== null).toBe(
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
    expect(server.activeId).toBe(acme.id);
  });

  it("leads another member with the page open to onboarding", async () => {
    server.organizations = [northwind, { ...acme, role: "member" }];
    const { router } = await renderPage();
    await screen.findByText("Only owners and admins can change it.");
    // Their session goes on naming it
    server.organizations = [northwind];
    returnToTab();
    await screen.findByText("Choose an organization");
    expect(router.state.location.pathname).toBe("/onboarding");
  });
});

describe("delete with a subscription", () => {
  it.each(["active", "trialing", "past_due", "unpaid", "paused"] as const)(
    "asks to cancel it first while it is %s, with a link to billing",
    async (status) => {
      server.organizations = [{ ...acme, subscription: { status } }];
      await renderPage();
      const notice = await screen.findByText(
        /^The organization still has a subscription/,
      );
      expect(
        within(notice).getByRole("link", { name: "Billing" }),
      ).toHaveAttribute("href", "/settings/billing");
      // The row can be stale, so only the API refuses
      expect(await findDeleteButton()).toBeEnabled();
    },
  );

  it("says when one that is set to cancel ends", async () => {
    const cancelAt = "2030-03-04T12:00:00.000Z";
    server.organizations = [{ ...acme, subscription: { cancelAt } }];
    await renderPage();
    const date = new Date(cancelAt).toLocaleDateString(undefined, {
      dateStyle: "medium",
    });
    expect(
      await screen.findByText(/^The subscription ends on/),
    ).toHaveTextContent(
      `ends on ${date}. You can delete the organization after that.`,
    );
  });

  it("says that a refused deletion did not happen, and why", async () => {
    const { user } = await renderPage();
    await user.click(await prepareDeletion(user));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/^Not deleted: Stripe still has/);
    expect(
      within(alert).getByRole("link", { name: "Billing" }),
    ).toHaveAttribute("href", "/settings/billing");
    expect(server.organizations).toHaveLength(2);
  });

  it("does not send anyone to Billing while it is off", async () => {
    server.isBillingEnabled = false;
    const { user } = await renderPage();
    await user.click(await prepareDeletion(user));
    const dialog = within(screen.getByRole("dialog"));
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "Contact support to delete the organization.",
    );
    expect(dialog.queryByRole("link")).toBeNull();
    // Nor the notice on the page behind
    const main = screen.getByRole("main", { hidden: true });
    expect(main).not.toHaveTextContent("subscription");
  });
});
