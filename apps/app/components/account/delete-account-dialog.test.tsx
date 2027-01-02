/** @file Deleting the account, from Settings and from onboarding. */

import { act, screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import {
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  onTestFinished,
  vi,
} from "vitest";

import {
  acme,
  alex,
  failure,
  goOffline,
  goOnline,
  hold,
  northwind,
  type Organization,
  renderApp,
  requestsTo,
  returnToTab,
  rosterOf,
  server,
  settle,
  userIdHeadersTo,
} from "#components/test-app";

const solo: Organization = {
  id: "org_s1o2l3o4",
  name: "Solo Studio",
  slug: "solo",
  role: "owner",
};

function belongTo(...organizations: Organization[]) {
  server.organizations = organizations;
  server.members = Object.fromEntries(
    organizations.map((org) => [org.id, rosterOf(org)]),
  );
}

let leave: MockInstance;
beforeEach(() => {
  belongTo(solo, northwind);
  leave = vi.spyOn(window.location, "replace").mockImplementation(() => {});
  return () => leave.mockRestore();
});

async function openDialog(user: UserEvent) {
  await user.click(
    await screen.findByRole("button", { name: "Delete account" }),
  );
  return within(await screen.findByRole("dialog"));
}

async function confirm(
  user: UserEvent,
  dialog: Awaited<ReturnType<typeof openDialog>>,
) {
  await user.type(await dialog.findByRole("textbox"), alex.email);
  await user.click(dialog.getByRole("button", { name: "Delete account" }));
}

it("names what goes too, and deletes only after the address is typed", async () => {
  const { user, router } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  const input = await dialog.findByRole("textbox");
  await waitFor(() => expect(input).toHaveFocus());
  expect(dialog.getByRole("list")).toHaveTextContent(/^Solo Studio$/);
  expect(dialog.getByText(/Workspaces with other members stay/)).toBeVisible();
  const button = dialog.getByRole("button", { name: "Delete account" });

  await user.type(input, "alex{Enter}");
  expect(button).toBeDisabled();
  expect(requestsTo("/delete-user")).toEqual([]);

  await user.clear(input);
  await user.type(input, `${alex.email.toUpperCase()}{Enter}`);
  await waitFor(() =>
    expect(leave).toHaveBeenCalledWith("/login?deleted=true"),
  );
  expect(userIdHeadersTo("/delete-user")).toEqual([alex.id]);
  expect(server.user).toBeNull();
  // Nothing moves until the browser has left
  expect(dialog.getByRole("button", { name: "Deleting..." })).toBeDisabled();
  expect(router.state.location.pathname).toBe("/settings/account");
});

it("links to where a sole owner can solve it, and offers no deletion", async () => {
  belongTo(acme, solo);
  const { user, router } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  expect(await dialog.findByRole("alert")).toHaveTextContent(
    "only owner of a workspace that others belong to. Make someone else an owner, or delete the workspace.",
  );
  expect(screen.getByRole("dialog")).toHaveFocus(); // Not "Close"
  expect(dialog.queryByRole("textbox")).toBeNull();
  expect(dialog.queryByText("Solo Studio")).toBeNull();
  expect(
    dialog.getByRole("link", { name: "Delete workspace Acme Inc" }),
  ).toHaveAttribute("href", "/acme/settings/general");
  await user.click(
    dialog.getByRole("link", { name: "Choose another owner of Acme Inc" }),
  );
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/acme/settings/members"),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("tells apart workspaces of one name that others have joined meanwhile", async () => {
  belongTo(acme, { ...northwind, name: acme.name, role: "owner" });
  const joined = server.members;
  server.members = Object.fromEntries(
    Object.entries(joined).map(([id, members]) => [id, members.slice(0, 1)]),
  );
  const { user } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  await dialog.findByRole("textbox");
  server.members = joined;
  await confirm(user, dialog);
  expect(
    await dialog.findByText(/For each workspace listed below/),
  ).toHaveTextContent("make someone else an owner or delete the workspace.");
  for (const slug of ["acme", "northwind"]) {
    const label = `Acme Inc (${slug})`;
    expect(dialog.getByText(label)).toBeVisible();
    for (const [name, page] of [
      [`Choose another owner of ${label}`, "members"],
      [`Delete workspace ${label}`, "general"],
    ]) {
      expect(dialog.getByRole("link", { name })).toHaveAttribute(
        "href",
        `/${slug}/settings/${page}`,
      );
    }
  }
});

it("shows what changed since the dialog was opened", async () => {
  const { user } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  await dialog.findByText("Solo Studio");
  // Everybody else leaves Northwind
  server.members[northwind.id] = server.members[northwind.id].slice(0, 1);
  await confirm(user, dialog);
  expect(await dialog.findByText("Northwind Labs")).toBeVisible();
  expect(dialog.getByRole("alert")).toHaveTextContent("Check the list");
  expect(server.user).not.toBeNull();

  // The longer list needs a new confirmation
  expect(dialog.getByRole("textbox")).toHaveValue("");
  await confirm(user, dialog);
  // Northwind has a plan
  expect(await dialog.findByText(/has to end first/)).toHaveTextContent(
    "Northwind Labs",
  );
  expect(dialog.getByRole("link", { name: "Billing" })).toHaveAttribute(
    "href",
    "/northwind/settings/billing",
  );
});

describe("with a live subscription", () => {
  const cancelAt = "2099-03-04T12:00:00.000Z";

  /** Nobody else belongs to the organization */
  function subscribe(subscription: Organization["subscription"]) {
    belongTo({ ...northwind, subscription });
    server.members[northwind.id] = server.members[northwind.id].slice(0, 1);
  }

  async function refuse(subscription: Organization["subscription"]) {
    subscribe(subscription);
    const { user } = await renderApp("/settings/account");
    return refuseIn(user);
  }

  async function refuseIn(user: UserEvent) {
    const dialog = await openDialog(user);
    await confirm(user, dialog);
    const alert = await dialog.findByRole("alert");
    expect(alert).toHaveTextContent(/^Not deleted: .*Northwind Labs/);
    return alert;
  }

  function expectLinks(alert: HTMLElement) {
    for (const [name, page] of [
      ["Billing", "billing"],
      ["Members", "members"],
    ]) {
      expect(within(alert).getByRole("link", { name })).toHaveAttribute(
        "href",
        `/northwind/settings/${page}`,
      );
    }
  }

  /** Once billing has answered, so that the text is final */
  async function expectNeutral(alert: HTMLElement) {
    await waitFor(() =>
      expect(requestsTo("/api/trpc/billing.subscription")).not.toEqual([]),
    );
    await settle();
    expect(alert).toHaveTextContent("You can cancel it or see its end date");
    expect(alert).not.toHaveTextContent("already set to end");
    expectLinks(alert);
  }

  it.each(["active", "trialing"] as const)(
    "says when it ends, and not to cancel it again, while %s",
    async (status) => {
      const alert = await refuse({ status, cancelAt });
      const date = new Date(cancelAt).toLocaleDateString(undefined, {
        dateStyle: "medium",
      });
      await waitFor(() =>
        expect(alert).toHaveTextContent(`already set to end on ${date}`),
      );
      expect(alert).toHaveTextContent("Come back after that");
      expect(alert).not.toHaveTextContent("cancel");
      expectLinks(alert);
      expect(server.user).not.toBeNull();
    },
  );

  it("offers to end it now where Billing does", async () => {
    const endNow = {
      stripeSubscriptionId: "sub_1",
      expectedCancelAt: cancelAt,
    };
    const alert = await refuse({ cancelAt, endNow });
    await waitFor(() =>
      expect(alert).toHaveTextContent(
        "Come back after that to delete your account, end the subscription now in Billing, or add another owner in Members.",
      ),
    );
    expectLinks(alert);
  });

  it.each([
    ["it renews", { cancelAt: null }],
    ["the date has passed", { cancelAt: "2020-03-04T12:00:00.000Z" }],
    ["the plan is already lost", { status: "unpaid", cancelAt }],
  ] as const)("gives no date if %s", async (_, subscription) => {
    await expectNeutral(await refuse(subscription));
  });

  it("gives no date if billing does not load", async () => {
    const data = { code: "FORBIDDEN", httpStatus: 403 };
    server.override = (path) =>
      path === "/api/trpc/billing.subscription"
        ? Response.json([{ error: { code: -32003, message: "No", data } }], {
            status: 403,
          })
        : undefined;
    await expectNeutral(await refuse({ cancelAt }));
  });

  it.each([
    [
      "SUBSCRIPTION_PAYMENT_PENDING",
      solo.id,
      /^Could not delete Solo Studio\. The first payment/,
    ],
    // Not on the list any more
    [
      "ORGANIZATION_HAS_ACTIVE_SUBSCRIPTION",
      "org_gone",
      /^Your workspaces have changed/,
    ],
  ])("says why, for %s of %s", async (code, organizationId, reason) => {
    belongTo(solo);
    const { user } = await renderApp("/settings/account");
    const dialog = await openDialog(user);
    server.override = (path) =>
      path === "/delete-user"
        ? Response.json({ code, organizationId }, { status: 400 })
        : undefined;
    await confirm(user, dialog);
    expect(await dialog.findByRole("alert")).toHaveTextContent(reason);
  });

  it("gives no date from an earlier visit to Billing", async () => {
    subscribe({ cancelAt });
    const { user, router } = await renderApp("/northwind/settings/billing");
    await screen.findByText(/^Ends on/);
    await act(() => router.navigate({ to: "/settings/account" }));
    // Renewal was resumed in another tab
    subscribe({ cancelAt: null });
    const release = hold("/api/trpc/billing.subscription");
    const alert = await refuseIn(user);
    expect(alert).not.toHaveTextContent("already set to end");
    expect(alert).not.toHaveTextContent("cancel");
    release();
    await expectNeutral(alert);
  });
});

it("tells apart workspaces with the same name", async () => {
  belongTo(solo, { ...northwind, name: solo.name });
  const { user } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  await dialog.findByText(`Solo Studio (${solo.slug})`);
});

it("asks to log in again when the sign-in is too old", async () => {
  const signOut = vi
    .spyOn(window.location, "href", "set")
    .mockImplementation(() => {});
  onTestFinished(() => signOut.mockRestore());
  const { user } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  server.override = (path) =>
    path === "/delete-user" ? failure(400, "SESSION_EXPIRED") : undefined;
  await confirm(user, dialog);
  expect(await dialog.findByRole("alert")).toHaveTextContent(
    "more than a day ago",
  );
  await user.click(dialog.getByRole("button", { name: "Log in again" }));
  await waitFor(() =>
    expect(signOut).toHaveBeenCalledWith(
      `/login?returnTo=${encodeURIComponent("/settings/account")}`,
    ),
  );
});

it("cannot be closed or sent twice while it runs", async () => {
  const { user } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  const release = hold("/delete-user");
  await user.type(await dialog.findByRole("textbox"), alex.email);
  const button = dialog.getByRole("button", { name: "Delete account" });
  act(() => {
    // Both before the next render
    button.click();
    button.click();
  });
  await user.keyboard("{Enter}{Escape}");
  expect(
    await dialog.findByRole("button", { name: "Deleting..." }),
  ).toBeDisabled();
  expect(requestsTo("/delete-user")).toHaveLength(1);
  release();
  await waitFor(() => expect(server.user).toBeNull());
  await waitFor(() =>
    expect(leave).toHaveBeenCalledWith("/login?deleted=true"),
  );
});

it("keeps showing what it deletes when the user returns to the tab meanwhile", async () => {
  const { user } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  const release = hold("/delete-user");
  await confirm(user, dialog);
  // Would be on the list after a refetch
  server.members[northwind.id] = server.members[northwind.id].slice(0, 1);
  returnToTab();
  await settle();
  expect(dialog.getByRole("list")).toHaveTextContent(/^Solo Studio$/);
  expect(dialog.getByRole("button", { name: "Deleting..." })).toBeDisabled();
  release();
});

it("goes to the login page when only the answer was lost", async () => {
  const { user, router } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  server.override = (path) => {
    if (path !== "/delete-user") return undefined;
    server.user = null;
    throw new TypeError("Failed to fetch");
  };
  await confirm(user, dialog);
  await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
});

it("retries when the workspaces do not load", async () => {
  const { user } = await renderApp("/settings/account");
  server.override = (path) =>
    path === "/api/trpc/account.deletionPreview" ? failure(503) : undefined;
  const dialog = await openDialog(user);
  expect(await dialog.findByRole("alert")).toHaveTextContent(
    "Couldn’t check your workspaces",
  );
  expect(dialog.queryByRole("textbox")).toBeNull();
  server.override = undefined;
  const release = hold("/api/trpc/account.deletionPreview");
  await user.click(dialog.getByRole("button", { name: "Retry" }));
  await dialog.findByText("Loading...");
  expect(dialog.queryByRole("alert")).toBeNull();
  release();
  await dialog.findByText("Solo Studio");

  // Reopened, it does not go by the list from last time either
  await user.keyboard("{Escape}");
  server.override = (path) =>
    path === "/api/trpc/account.deletionPreview" ? failure(503) : undefined;
  const reopened = await openDialog(user);
  await reopened.findByRole("button", { name: "Retry" });
  expect(reopened.queryByRole("textbox")).toBeNull();
});

it("offers to retry when offline, instead of loading forever", async () => {
  const { user } = await renderApp("/settings/account");
  goOffline();
  const dialog = await openDialog(user);
  await dialog.findByRole("button", { name: "Retry" });
});

it("keeps the form and names a lost connection", async () => {
  const { user } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  await dialog.findByRole("textbox");
  goOffline();
  await confirm(user, dialog);
  const message = "Network error. Please check your connection and try again.";
  expect(await dialog.findByRole("alert")).toHaveTextContent(message);
  await settle(); // The list fails to load again too
  expect(dialog.getByRole("alert")).toHaveTextContent(message);
  expect(dialog.getByRole("textbox")).toHaveValue(alex.email);

  goOnline();
  const release = hold("/delete-user");
  await user.click(dialog.getByRole("button", { name: "Delete account" }));
  expect(
    await dialog.findByRole("button", { name: "Deleting..." }),
  ).toBeDisabled();
  release();
  await waitFor(() =>
    expect(leave).toHaveBeenCalledWith("/login?deleted=true"),
  );
});

it("works from onboarding, after the last workspace is gone", async () => {
  belongTo();
  const { user } = await renderApp("/onboarding");
  const dialog = await openDialog(user);
  await confirm(user, dialog);
  expect(dialog.queryByText(/Workspaces with other members/)).toBeNull();
  await waitFor(() =>
    expect(leave).toHaveBeenCalledWith("/login?deleted=true"),
  );
});
